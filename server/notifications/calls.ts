import { randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  CallEndReasonValue,
  CallRecordValue,
  CallTriggerValue,
} from '../../contracts/index.ts';
import type { Apns, ApnsInput } from './apns.ts';
import type { CallTimers, CallsOptions, RingCallInput, RingCallResult } from './call-types.ts';
export type { CallsOptions, RingCallInput, RingCallResult } from './call-types.ts';
import {
  CALL_FUSE_MAX,
  CALL_FUSE_WINDOW_MS,
  CALL_REASON_MAX,
  CALL_RETENTION_MS,
  CALL_RINGING_DEADLINE_MS,
  CALL_RING_TIMEOUT_MS,
  activeCallRow,
  finishCallRow,
  hasLiveCallRow,
  insertQueuedCall,
  matchesRingSecret,
  migrateCallTables,
  parseCallTranscript,
  readCallById,
  readCallRow,
  recentBotCallRows,
  recentRingCount,
  saveCallTranscriptRow,
  toCallRecord,
  trimCallReason,
} from './call-store.ts';
import type { CallRow, SaveCallTranscriptInput } from './call-store.ts';
import type { EventBus } from './events.ts';
import { createCallLiveness, type CallLiveness } from './call-liveness.ts';

export {
  CALL_FUSE_MAX,
  CALL_FUSE_WINDOW_MS,
  CALL_RETENTION_MS,
  CALL_RINGING_DEADLINE_MS,
  CALL_RING_TIMEOUT_MS,
};

export class Calls {
  declare db: DatabaseSync;
  declare apns: Apns | null;
  declare bus: EventBus;
  declare muted: (account: string, botId: string) => boolean;
  declare botName: (botId: string) => string;
  declare now: () => number;
  declare log: (chatId: string | null, kind: string, message: string) => void;
  declare ringingDeadlineMs: number;
  declare ringTimeoutMs: number;
  declare timers: Map<string, CallTimers>;
  declare liveness: CallLiveness;
  declare closed: boolean;

  constructor({
    db,
    apns = null,
    bus,
    muted = () => false,
    botName = () => 'Bot',
    now = Date.now,
    log = () => {},
    ringingDeadlineMs = CALL_RINGING_DEADLINE_MS,
    ringTimeoutMs = CALL_RING_TIMEOUT_MS,
    audioLostMs,
  }: CallsOptions) {
    this.db = db;
    this.apns = apns;
    this.bus = bus;
    this.muted = muted;
    this.botName = botName;
    this.now = now;
    this.log = log;
    this.ringingDeadlineMs = ringingDeadlineMs;
    this.ringTimeoutMs = ringTimeoutMs;
    this.timers = new Map();
    this.closed = false;
    this.liveness = createCallLiveness({
      db,
      now,
      audioLostMs,
      onStale: (account) => this.endStaleCalls(account),
    });
    migrateCallTables(this.db, this.now());
  }

  close() {
    this.closed = true;
    for (const callId of [...this.timers.keys()]) this.clearTimers(callId);
    this.liveness.close();
  }

  private endStaleCalls(account: string) {
    if (this.closed) return;
    for (const { callId, endedAt, reason } of this.liveness.stale(account))
      this.transitionEnd(account, callId, reason, false, endedAt);
  }

  accountCallsOn(account: string): boolean {
    return Boolean(this.db.prepare('SELECT 1 FROM call_accounts WHERE account=?').get(account));
  }

  setAccountCalls(account: string, on: boolean): { on: boolean } {
    if (on) {
      this.db
        .prepare('INSERT OR IGNORE INTO call_accounts (account, createdAt) VALUES (?,?)')
        .run(account, this.now());
    } else {
      this.db.prepare('DELETE FROM call_accounts WHERE account=?').run(account);
    }
    this.bus.publish('settings.changed', { key: 'calls' }, { audience: [account] });
    return { on };
  }

  botCallsOn(account: string, botId: string): boolean {
    return Boolean(
      this.db.prepare('SELECT 1 FROM call_bots WHERE account=? AND botId=?').get(account, botId),
    );
  }

  setBotCalls(
    account: string,
    botId: string,
    onNeedsYou: boolean,
  ): { botId: string; onNeedsYou: boolean } {
    if (onNeedsYou) {
      this.db
        .prepare('INSERT OR IGNORE INTO call_bots (account, botId, createdAt) VALUES (?,?,?)')
        .run(account, botId, this.now());
    } else {
      this.db.prepare('DELETE FROM call_bots WHERE account=? AND botId=?').run(account, botId);
    }
    this.bus.publish('settings.changed', { botId, key: 'calls' }, { audience: [account] });
    return { botId, onNeedsYou };
  }

  private row(account: string, callId: string): CallRow | undefined {
    return readCallRow(this.db, account, callId);
  }

  read(account: string, callId: string): CallRecordValue | null {
    const row = this.row(account, callId);
    return row ? toCallRecord(row) : null;
  }

  readDetail(
    account: string,
    callId: string,
  ): { call: CallRecordValue; transcript: ReturnType<typeof parseCallTranscript> } | null {
    const row = this.row(account, callId);
    if (!row) return null;
    return {
      call: toCallRecord(row),
      transcript: parseCallTranscript(row.transcriptJson),
    };
  }

  active(account: string): CallRecordValue | null {
    this.endStaleCalls(account);
    const row = activeCallRow(this.db, account);
    return row ? toCallRecord(row) : null;
  }

  armRequestCall(input: {
    account: string;
    botId: string;
    botName: string;
    chatId: string;
    when: 'done' | 'needs_you';
    target: string;
    reason?: string | null;
  }): { status: 'armed' | 'already_armed' | 'calls_off'; call: CallRecordValue | null } {
    if (!this.accountCallsOn(input.account)) return { status: 'calls_off', call: null };
    const trigger: CallTriggerValue = input.when === 'done' ? 'request_done' : 'request_needs_you';
    const existing = this.db
      .prepare('SELECT * FROM calls WHERE account=? AND trigger=? AND target=?')
      .get(input.account, trigger, input.target) as CallRow | undefined;
    if (existing) return { status: 'already_armed', call: toCallRecord(existing) };
    const id = randomUUID();
    insertQueuedCall(this.db, { ...input, id, trigger, createdAt: this.now() });
    return { status: 'armed', call: this.read(input.account, id) };
  }

  queuedRequestCall(
    account: string,
    trigger: 'request_done' | 'request_needs_you',
    target: string,
  ): CallRecordValue | null {
    const row = this.db
      .prepare("SELECT * FROM calls WHERE account=? AND trigger=? AND target=? AND status='queued'")
      .get(account, trigger, target) as CallRow | undefined;
    return row ? toCallRecord(row) : null;
  }

  async ringCall(input: RingCallInput): Promise<RingCallResult> {
    const none = (
      status: RingCallResult['status'],
      call: CallRecordValue | null = null,
    ): RingCallResult => ({ ringed: false, status, call, ringedDeviceIds: [] });

    if (!this.accountCallsOn(input.account)) {
      if (input.existingCallId)
        finishCallRow(this.db, input.account, input.existingCallId, 'calls_off', this.now());
      return none('calls_off');
    }
    if (this.muted(input.account, input.botId)) {
      if (input.existingCallId)
        finishCallRow(this.db, input.account, input.existingCallId, 'calls_off', this.now());
      return none('muted');
    }
    this.endStaleCalls(input.account);
    if (hasLiveCallRow(this.db, input.account, input.existingCallId)) return none('busy');
    if (
      recentRingCount(this.db, input.account, this.now() - CALL_FUSE_WINDOW_MS) >= CALL_FUSE_MAX
    ) {
      if (input.existingCallId)
        finishCallRow(this.db, input.account, input.existingCallId, 'fuse', this.now());
      this.log(
        input.chatId,
        'fault',
        `Call fuse tripped for ${input.botName}: ${CALL_FUSE_MAX} rings in the last hour. Falling back to ordinary notification.`,
      );
      return none('fuse');
    }
    if (!this.apns?.available) return none('no_device');
    const targets = await this.apns.voipTargets(input.account);
    if (!targets.length) return none('no_device');

    const callRow = this.ensureQueuedRow(input);
    if (!callRow) return none('duplicate');
    if (callRow.status !== 'queued') return none('duplicate', toCallRecord(callRow));

    const ringSecret = randomBytes(16).toString('hex');
    this.db
      .prepare(
        "UPDATE calls SET ringSecret=?,reason=COALESCE(?,reason) WHERE id=? AND account=? AND status='queued'",
      )
      .run(ringSecret, trimCallReason(input.reason), callRow.id, input.account);
    const result = await this.apns.sendVoip(input.account, {
      callId: callRow.id,
      botName: callRow.botName,
      expiresAt: this.now() + this.ringTimeoutMs,
      ringReceipt: ringSecret,
    });
    if (!result.sentDeviceIds.length) {
      finishCallRow(this.db, input.account, callRow.id, 'push_undelivered', this.now());
      return none('push_failed', this.read(input.account, callRow.id));
    }

    this.db
      .prepare("UPDATE calls SET status='ringing' WHERE id=? AND account=? AND status='queued'")
      .run(callRow.id, input.account);
    const updated = this.read(input.account, callRow.id)!;
    this.publish(input.account, updated);
    this.armTimers(input.account, updated, result.sentDeviceIds, input.fallbackPush);
    return {
      ringed: true,
      status: 'ringing',
      call: updated,
      ringedDeviceIds: result.sentDeviceIds,
    };
  }

  async deliverFallbackPush(
    account: string,
    input: ApnsInput & { botId: string },
  ): Promise<boolean> {
    if (!this.apns?.available) return false;
    return this.apns.announce(account, input);
  }

  private ensureQueuedRow(input: RingCallInput): CallRow | undefined {
    if (input.existingCallId) return this.row(input.account, input.existingCallId);
    const existing = this.db
      .prepare('SELECT * FROM calls WHERE account=? AND trigger=? AND target=?')
      .get(input.account, input.trigger, input.target) as CallRow | undefined;
    if (existing) return existing;
    const id = randomUUID();
    insertQueuedCall(this.db, { ...input, id, createdAt: this.now() });
    return this.row(input.account, id);
  }

  startUserCall(input: {
    account: string;
    botId: string;
    botName: string;
    chatId: string;
    deviceId?: string | null;
  }): { call: CallRecordValue } | { conflict: true; active: CallRecordValue } {
    const active = this.active(input.account);
    if (active) return { conflict: true, active };
    const id = randomUUID();
    const now = this.now();
    this.db
      .prepare(
        `INSERT INTO calls (id, account, botId, botName, chatId, trigger, target, status, answeredDevice, createdAt, answeredAt)
         VALUES (?,?,?,?,?,'user_call',?,'answered',?,?,?)`,
      )
      .run(
        id,
        input.account,
        input.botId,
        input.botName.slice(0, 60),
        input.chatId,
        `user:${id}`,
        input.deviceId ?? null,
        now,
        now,
      );
    const created = this.read(input.account, id)!;
    this.publish(input.account, created);
    return { call: created };
  }

  recentForBot(account: string, botId: string, limit = 10): CallRecordValue[] {
    return recentBotCallRows(this.db, account, botId, limit).map(toCallRecord);
  }
  receiveRingReceipt(
    callId: string,
    input: {
      ringReceipt: string;
      status: 'rang' | 'callkit_refused' | 'signed_out';
      error?: string;
    },
  ): { ok: true; status: string } | { ok: false; httpStatus: 401 | 404 } {
    const row = readCallById(this.db, callId);
    if (!row) return { ok: false, httpStatus: 404 };
    if (!matchesRingSecret(row.ringSecret, input.ringReceipt))
      return { ok: false, httpStatus: 401 };
    if (input.status === 'rang') {
      this.reportRinging(row.account, callId);
      return { ok: true, status: 'ringing' };
    }
    this.log(
      row.chatId,
      'fault',
      `VoIP ring receipt for ${row.botName}: ${input.status}${input.error ? ` (${input.error.slice(0, 120)})` : ''}`,
    );
    return { ok: true, status: input.status };
  }

  reportRinging(
    account: string,
    callId: string,
  ): { changed: boolean; call: CallRecordValue } | null {
    const row = this.row(account, callId);
    if (!row) return null;
    if (row.status !== 'ringing') return { changed: false, call: toCallRecord(row) };
    const changed =
      row.ringingAt === null &&
      this.db
        .prepare(
          "UPDATE calls SET ringingAt=? WHERE id=? AND account=? AND status='ringing' AND ringingAt IS NULL",
        )
        .run(this.now(), callId, account).changes === 1;
    const entry = this.timers.get(callId);
    if (entry?.ringingDeadline) {
      clearTimeout(entry.ringingDeadline);
      entry.ringingDeadline = undefined;
    }
    const updated = this.read(account, callId)!;
    if (changed) this.publish(account, updated);
    return { changed, call: updated };
  }

  answer(
    account: string,
    callId: string,
    deviceId: string,
  ): { outcome: 'accepted' | 'already_answered' | 'ended'; call: CallRecordValue } | null {
    const row = this.row(account, callId);
    if (!row) return null;
    if (row.status === 'ended') return { outcome: 'ended', call: toCallRecord(row) };
    if (row.status === 'answered') {
      return {
        outcome: row.answeredDevice === deviceId ? 'accepted' : 'already_answered',
        call: toCallRecord(row),
      };
    }
    const changes = this.db
      .prepare(
        "UPDATE calls SET status='answered', answeredDevice=?, answeredAt=? WHERE id=? AND account=? AND status IN ('queued','ringing')",
      )
      .run(deviceId, this.now(), callId, account).changes;
    this.clearTimers(callId);
    const updated = this.read(account, callId)!;
    if (changes === 1) {
      this.publish(account, updated);
      return { outcome: 'accepted', call: updated };
    }
    return {
      outcome:
        updated.status === 'ended'
          ? 'ended'
          : updated.answeredDevice === deviceId
            ? 'accepted'
            : 'already_answered',
      call: updated,
    };
  }

  decline(account: string, callId: string) {
    return this.transitionEnd(account, callId, 'declined', false);
  }

  unanswered(account: string, callId: string) {
    return this.transitionEnd(account, callId, 'no_answer', true);
  }

  end(account: string, callId: string, reason: 'completed' | 'failed' = 'completed') {
    return this.transitionEnd(account, callId, reason, false);
  }

  saveTranscript(input: SaveCallTranscriptInput): string {
    return saveCallTranscriptRow(this.db, {
      ...input,
      id: randomUUID(),
      endedAt: input.endedAt ?? this.now(),
    });
  }

  private transitionEnd(
    account: string,
    callId: string,
    reason: CallEndReasonValue,
    sendFallback: boolean,
    endedAt = this.now(),
  ): { changed: boolean; call: CallRecordValue } | null {
    const row = this.row(account, callId);
    if (!row) return null;
    if (row.status === 'ended') return { changed: false, call: toCallRecord(row) };
    const timer = this.timers.get(callId);
    this.clearTimers(callId);
    this.liveness.forget(callId);
    const changed = finishCallRow(this.db, account, callId, reason, endedAt);
    const updated = this.read(account, callId)!;
    if (changed) {
      this.publish(account, updated);
      if (sendFallback && timer?.fallbackPush && timer.ringedDeviceIds.size) {
        void timer.fallbackPush(timer.ringedDeviceIds).catch(() => {});
      }
    }
    return { changed, call: updated };
  }

  private armTimers(
    account: string,
    call: CallRecordValue,
    ringedDeviceIds: string[],
    fallbackInput?: ApnsInput & { botId: string },
  ) {
    this.clearTimers(call.id);
    const fallbackPush = fallbackInput
      ? async (deviceIds: ReadonlySet<string>) => {
          await this.apns?.announce(account, fallbackInput, { onlyDeviceIds: deviceIds });
        }
      : undefined;
    const entry: CallTimers = { ringedDeviceIds: new Set(ringedDeviceIds), fallbackPush };
    entry.ringingDeadline = setTimeout(() => {
      if (this.closed) return;
      const current = this.row(account, call.id);
      if (!current || current.status !== 'ringing' || current.ringingAt !== null) return;
      this.transitionEnd(account, call.id, 'push_undelivered', true);
    }, this.ringingDeadlineMs);
    entry.ringingDeadline.unref?.();

    entry.ringTimeout = setTimeout(() => {
      if (this.closed) return;
      const current = this.row(account, call.id);
      if (!current || current.status !== 'ringing') return;
      this.transitionEnd(account, call.id, 'no_answer', true);
    }, this.ringTimeoutMs);
    entry.ringTimeout.unref?.();

    this.timers.set(call.id, entry);
  }

  private clearTimers(callId: string) {
    const entry = this.timers.get(callId);
    if (!entry) return;
    if (entry.ringingDeadline) clearTimeout(entry.ringingDeadline);
    if (entry.ringTimeout) clearTimeout(entry.ringTimeout);
    this.timers.delete(callId);
  }

  private publish(account: string, call: CallRecordValue) {
    this.bus.publish(
      'call.updated',
      { callId: call.id, chatId: call.chatId, botId: call.botId, status: call.status },
      { audience: [account] },
    );
  }
}
