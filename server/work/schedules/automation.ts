import { createHash, randomUUID } from 'node:crypto';
import { required } from '../../access/index.ts';
import { scheduleEnding } from '../delivery-endings.ts';
import { dayAt, nextOccurrence } from './next-occurrence.ts';
import * as changeCards from './schedule-changes.ts';
import { skipNextSchedule, snoozeSchedule } from './schedule-reschedule.ts';
import * as scheduleState from './schedule-state.ts';
import { tick } from './schedule-occurrences.ts';
import {
  answerProposal,
  occurrenceEvent,
  occurrenceOpened,
  planScheduleCreate,
  planScheduleEnablement,
  resumeRefusal,
  SCHEDULE_COLUMNS,
} from './schedule-lifecycle.ts';
import { isEvent, isKnownType, normalizeSpec, ZONED_TYPES } from './schedule-spec.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { Store } from '../../store/index.ts';
import type { ChangeStatus, OccurrenceEvent } from './schedule-lifecycle.ts';
import type {
  ChangeCard,
  ChangeRow,
  CreateOptions,
  ArrivalWatchCheck,
  PreparedChange,
  ProposalRow,
  Schedule,
  ScheduleLocation,
  SchedulePatch,
  ScheduleProposal,
  ScheduleRow,
  ScheduleState,
  ScheduleStateInput,
  ScheduleSubmit,
} from './schedule-records.ts';
import type { ArrivalWatchSpec, ScheduleSpec, SpecInput } from './schedule-spec.ts';
import type { Clock, Timestamp } from '../units.ts';

export { dayAt, nextOccurrence } from './next-occurrence.ts';
export {
  advanceSchedule,
  answerChange,
  answerProposal,
  changeTransitions,
  occurrenceTransitions,
  planScheduleCreate,
  planScheduleEnablement,
  planScheduleWrite,
  proposalTransitions,
} from './schedule-lifecycle.ts';
export type {
  ChangeStatus,
  OccurrenceEvent,
  OccurrenceStatus,
  ProposalStatus,
} from './schedule-lifecycle.ts';
export type {
  ArrivalWatchCheck,
  ChangeAction,
  ChangeCard,
  PreparedChange,
  Schedule,
  ScheduleProposal,
  ScheduleState,
  ScheduleStateInput,
} from './schedule-records.ts';

export type SuppressingRule = { id: string; text: string; account: string };

export class Automation {
  declare store: Store;
  declare db: DatabaseSync;
  declare submit: ScheduleSubmit;
  declare now: Clock;
  declare closed: boolean;
  declare busy: boolean;
  declare rehearsal: boolean;
  declare suppressedBy: (scheduleId: string) => SuppressingRule | null;
  declare timer: NodeJS.Timeout;
  declare policy?: {
    decide(effect: { action: string }, principals: string[]): { decision: string; reason?: string };
  };
  declare requesters?: {
    recordSchedule(id: string, account: string): void;
    schedule(id: string): string | null | undefined;
    run(runId: string): string | null | undefined;
  };
  declare checkArrivalWatch?: ArrivalWatchCheck;
  declare onChanged?: (schedule: Schedule | null | undefined, removedId?: string) => void;
  declare mayRun?: (requester: string, chatId: string) => boolean;
  constructor(
    store: Store,
    submit: ScheduleSubmit,
    { now = Date.now, rehearsal = false }: { now?: Clock; rehearsal?: boolean } = {},
  ) {
    this.store = store;
    this.db = store.db;
    this.submit = submit;
    this.now = now;
    this.closed = false;
    this.busy = false;
    this.rehearsal = rehearsal;
    this.suppressedBy = () => null;
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS schedules (id TEXT PRIMARY KEY, botId TEXT NOT NULL,chatId TEXT NOT NULL,prompt TEXT NOT NULL,
      spec TEXT NOT NULL,nextDue INTEGER,enabled INTEGER NOT NULL DEFAULT 1,lastDay TEXT NOT NULL DEFAULT '');
      CREATE TABLE IF NOT EXISTS schedule_occurrences (id TEXT PRIMARY KEY,scheduleId TEXT NOT NULL,due INTEGER NOT NULL,status TEXT NOT NULL,error TEXT);`);
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS schedule_proposals (id TEXT PRIMARY KEY,chatId TEXT NOT NULL,prompt TEXT NOT NULL,spec TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending')",
    );
    const proposed = this.db.prepare('PRAGMA table_info(schedule_proposals)').all();
    if (!proposed.some((column) => column.name === 'proposedAt'))
      this.db.exec('ALTER TABLE schedule_proposals ADD COLUMN proposedAt INTEGER');
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS schedule_requests (requestId TEXT PRIMARY KEY,scheduleId TEXT NOT NULL,fingerprint TEXT NOT NULL,created INTEGER NOT NULL)',
    );
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS schedule_trash (id TEXT PRIMARY KEY,botId TEXT NOT NULL,chatId TEXT NOT NULL,row TEXT NOT NULL,deleted INTEGER NOT NULL)',
    );
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS schedule_changes (id TEXT PRIMARY KEY,chatId TEXT NOT NULL,requestKey TEXT NOT NULL UNIQUE,fingerprint TEXT NOT NULL,
      botId TEXT NOT NULL,account TEXT NOT NULL,changes TEXT NOT NULL,note TEXT,status TEXT NOT NULL DEFAULT 'pending',created INTEGER NOT NULL,decided INTEGER)`);
    this.timer = setInterval(() => {
      void this.tick();
    }, 2000);
    this.timer.unref();
  }
  outcome(scheduleId: string, account: string) {
    const rule = this.suppressedBy(scheduleId);
    return {
      ending: scheduleEnding(this.db, scheduleId),
      suppressedBy: rule ? { text: rule.account === account ? rule.text : null } : null,
    };
  }
  list(): Schedule[] {
    const revisions = new Map(
      (
        this.db
          .prepare(
            "SELECT setting,MAX(id) AS revision FROM preference_audit WHERE setting >= 'schedule:' AND setting < 'schedule;' GROUP BY setting",
          )
          .all() as { setting: string; revision: number }[]
      ).map((row) => [row.setting.slice('schedule:'.length), row.revision] as const),
    );
    return (this.db.prepare('SELECT * FROM schedules ORDER BY rowid DESC').all() as ScheduleRow[])
      .map((s) => ({ ...s, spec: JSON.parse(s.spec), revision: revisions.get(s.id) ?? 0 }))
      .filter((s) => isKnownType(s.spec?.type));
  }
  proposals({ history = false }: { history?: boolean } = {}): ScheduleProposal[] {
    return (
      this.db
        .prepare(
          `SELECT * FROM schedule_proposals ${history ? '' : "WHERE status='pending'"} ORDER BY rowid DESC`,
        )
        .all() as ProposalRow[]
    ).map((p) => ({ ...p, spec: JSON.parse(p.spec) }));
  }
  botSpec(input: SpecInput): ScheduleSpec {
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw new Error('Schedule must be an object.');
    const { timezone: _guess, ...asked } = input;
    const zoned =
      ZONED_TYPES.includes(asked.type as string) ||
      (asked.type === 'interval' &&
        ['days', 'start', 'end'].some((key) => Object.hasOwn(asked, key)));
    const timezone = this.store.settings().timezone;
    if (zoned && !timezone)
      throw new Error(
        'Set the workspace timezone once before proposing a daily, weekly, monthly or windowed task (request_workspace_timezone asks for it here). Do not guess a timezone.',
      );
    return normalizeSpec(asked, { timezone });
  }
  propose(input: { chatId: string; prompt: string; spec: SpecInput }) {
    input = { ...input, spec: this.botSpec(input.spec) };
    this.store.chat(input.chatId);
    required(input.prompt, 'Scheduled prompt', 16000);
    const occurrences = this.preview(input.spec as ScheduleSpec);
    if (!occurrences.length && !isEvent(input.spec))
      throw new Error('Schedule has no future occurrence.');
    if (this.proposals().length >= 20) throw new Error('Resolve pending schedule proposals first.');
    const id = randomUUID();
    this.db
      .prepare(
        'INSERT INTO schedule_proposals(id,chatId,prompt,spec,proposedAt) VALUES (?,?,?,?,?)',
      )
      .run(id, input.chatId, input.prompt, JSON.stringify(input.spec), this.now());
    return {
      id,
      status: 'needs_owner_approval',
      spec: input.spec,
      occurrences,
      notice:
        input.spec.type === 'arrival_watch'
          ? 'Not active yet. The person can start this watch from the card.'
          : input.spec.delivery === 'call'
            ? 'Not active yet. An approval card is shown in this conversation. Once the person approves it here, Botroom will prepare the reply and ring their iPhone at each scheduled time (requires Calls to be turned on).'
            : 'Not active yet. An approval card is shown in this conversation. The user can approve or deny it here; do not send them elsewhere. If the person asked only for a reminder, state that it appears in Botroom once approved, not by push, email or SMS.',
    };
  }
  decide(id: string, approved: boolean, account: string | null | undefined) {
    if (typeof approved !== 'boolean') throw new Error('Approval must be true or false.');
    const proposal = this.proposals().find((p) => p.id === id);
    if (!proposal || answerProposal(proposal.status, approved).disposition !== 'applied')
      throw new Error('Pending schedule proposal not found.');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const schedule = this.settleProposal(proposal, approved, account);
      this.db.exec('COMMIT');
      return { schedule, approved };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  settleProposal(
    proposal: ScheduleProposal,
    approved: boolean,
    account: string | null | undefined,
  ): Schedule | null {
    const answer = answerProposal(proposal.status, approved);
    if (answer.disposition !== 'applied') throw new Error('Pending schedule proposal not found.');
    const schedule = approved
      ? this.create(proposal, {
          reviewed: true,
          account,
          arrivalProposal: proposal.spec.type === 'arrival_watch',
        })
      : null;
    const moved = this.db
      .prepare("UPDATE schedule_proposals SET status=? WHERE id=? AND status='pending'")
      .run(answer.status, proposal.id).changes;
    if (moved !== 1) throw new Error('Pending schedule proposal not found.');
    return schedule;
  }
  preview(spec: ScheduleSpec): Timestamp[] {
    if (isEvent(spec)) return [];
    let after = this.now(),
      day = '';
    const occurrences = [];
    for (let i = 0; i < 3; i++) {
      const due = nextOccurrence(spec, after, day);
      if (!due) break;
      occurrences.push(due);
      day = dayAt(spec, due);
      after = due;
    }
    return occurrences;
  }
  authorize(chatId: string, reviewed: boolean | undefined = false): void {
    if (!this.policy) return;
    const chat = this.store.chat(chatId);
    const result = this.policy.decide({ action: 'schedule' }, [...chat.lineage, chat.botId]);
    if (result.decision === 'deny' || (result.decision === 'ask' && !reviewed))
      throw new Error(`Schedule blocked by current policy: ${result.reason}`);
  }
  create(
    { chatId, prompt, spec }: { chatId: string; prompt: string; spec: SpecInput | ScheduleSpec },
    {
      reviewed = false,
      account,
      arrivalProposal = false,
      workReadOnlyWatch = false,
    }: CreateOptions = {},
  ): Schedule {
    const chat = this.store.chat(chatId);
    required(prompt, 'Scheduled prompt', 16000);
    spec = normalizeSpec(spec);
    this.authorize(chatId, reviewed);
    if (spec.type === 'arrival_watch') {
      const arrival = spec as ArrivalWatchSpec;
      const cardlessWork = Boolean(
        workReadOnlyWatch && arrival.workItemId && !arrival.standing?.length,
      );
      if ((!arrivalProposal && !cardlessWork) || !this.checkArrivalWatch)
        throw new Error('A watch requires an exact approval in the conversation.');
      this.checkArrivalWatch(chatId, arrival, account);
    }
    if (this.list().length >= 100) throw new Error('Schedule limit reached.');
    const plan = planScheduleCreate({
      event: isEvent(spec),
      upcoming: isEvent(spec) ? null : this.preview(spec as ScheduleSpec)[0],
    });
    if (plan.refuse) throw new Error('Schedule must have a future occurrence.');
    const { nextDue } = plan;
    const id = randomUUID();
    this.db
      .prepare('INSERT INTO schedules(id,botId,chatId,prompt,spec,nextDue) VALUES (?,?,?,?,?,?)')
      .run(id, chat.botId, chatId, prompt, JSON.stringify(spec), nextDue);
    if (account) this.requesters?.recordSchedule(id, account);
    const created = this.list().find((s) => s.id === id) as Schedule;
    this.onChanged?.(created);
    return created;
  }
  createOnce(
    input: { chatId: string; prompt: string; spec: SpecInput | ScheduleSpec },
    options: CreateOptions | undefined,
    requestId: unknown,
  ) {
    if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{8,80}$/.test(requestId))
      throw new Error('Request ID must be 8-80 letters, digits, hyphens or underscores.');
    const canonical = (value: unknown) =>
      JSON.stringify(value, (_key, v) =>
        v && typeof v === 'object' && !Array.isArray(v)
          ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
          : v,
      );
    const fingerprint = canonical([input.chatId, input.prompt, input.spec]);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const prior = this.db
        .prepare('SELECT * FROM schedule_requests WHERE requestId=?')
        .get(requestId) as
        | { requestId: string; scheduleId: string; fingerprint: string; created: Timestamp }
        | undefined;
      if (prior) {
        if (prior.fingerprint !== fingerprint)
          throw Object.assign(
            new Error('This request ID was already used for a different schedule.'),
            { status: 409 },
          );
        const schedule = this.list().find((s) => s.id === prior.scheduleId);
        if (!schedule)
          throw Object.assign(new Error('The schedule for this request no longer exists.'), {
            status: 409,
          });
        this.db.exec('COMMIT');
        return { schedule, replayed: true };
      }
      const schedule = this.create(input, options);
      this.db
        .prepare('INSERT INTO schedule_requests VALUES (?,?,?,?)')
        .run(requestId, schedule.id, fingerprint, this.now());
      this.db.exec('COMMIT');
      return { schedule, replayed: false };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  setEnabled(id: string, enabled: boolean): Schedule | undefined {
    if (typeof enabled !== 'boolean') throw new Error('Enabled must be true or false.');
    const schedule = this.list().find((s) => s.id === id);
    if (!schedule) throw new Error('Schedule not found.');
    const event = isEvent(schedule.spec),
      plan = planScheduleEnablement({ wantEnabled: enabled, event });
    if (plan.authorize) this.authorize(schedule.chatId);
    const next =
      plan.due === 'none'
        ? null
        : plan.due === 'resume'
          ? nextOccurrence(schedule.spec, this.now(), schedule.lastDay)
          : schedule.nextDue;
    if (resumeRefusal({ wantEnabled: enabled, event, nextDue: next }))
      throw new Error('This one-time schedule has expired. Create a new future occurrence.');
    this.patchSchedule(id, { enabled: plan.enabled ? 1 : 0, nextDue: next });
    if (plan.cancelPending) this.moveOccurrences('cancel', 'scheduleId=?', [id]);
    const changed = this.list().find((s) => s.id === id);
    this.onChanged?.(changed);
    return changed;
  }
  runOnce(id: string, operationId: unknown) {
    const schedule = this.db.prepare('SELECT id,spec FROM schedules WHERE id=?').get(id) as
      | Pick<ScheduleRow, 'id' | 'spec'>
      | undefined;
    if (!schedule) throw new Error('Schedule not found.');
    if (JSON.parse(schedule.spec).type === 'arrival_watch')
      throw new Error('This watch checks on its own cadence. Resume it if it is paused.');
    const occurrenceId = `schedule-${id}-run-${createHash('sha256').update(String(operationId)).digest('hex').slice(0, 24)}`;
    const inserted =
      this.db
        .prepare('INSERT OR IGNORE INTO schedule_occurrences VALUES (?,?,?,?,NULL)')
        .run(occurrenceId, id, this.now(), occurrenceOpened(0)).changes === 1;
    if (inserted) setTimeout(() => void this.tick(), 0).unref?.();
    return { scheduleId: id, occurrenceId, replayed: !inserted };
  }
  requester(id: string): string | null | undefined {
    return this.requesters?.schedule(id);
  }
  locate(id: unknown): ScheduleLocation | null {
    return scheduleState.locate(this, id);
  }
  revision(id: string): number {
    return scheduleState.revision(this, id);
  }
  approvedPrompt(occurrenceId: string): string | null {
    return scheduleState.approvedPrompt(this, occurrenceId);
  }
  state(id: string): ScheduleState | null {
    return scheduleState.state(this, id);
  }
  setState(
    id: string,
    next: ScheduleStateInput | null,
    options: {
      expectedRevision?: number;
      actor?: string;
      reviewed?: boolean;
      standing?: boolean;
    } = {},
  ) {
    return scheduleState.setState(this, id, next, options);
  }
  sameState(id: string, next: ScheduleStateInput): boolean {
    return scheduleState.sameState(this, id, next);
  }
  write(
    id: string,
    next: ScheduleState | null,
    reviewed: boolean | undefined,
    standing = false,
  ): void {
    scheduleState.write(this, id, next, reviewed, standing);
  }
  patchSchedule(id: string, patch: SchedulePatch): void {
    const keys = Object.keys(patch);
    if (!keys.length || keys.some((key) => !SCHEDULE_COLUMNS.includes(key)))
      throw new Error('Unknown schedule column.');
    this.db
      .prepare(`UPDATE schedules SET ${keys.map((key) => `${key}=?`).join(',')} WHERE id=?`)
      .run(...keys.map((key) => patch[key as keyof SchedulePatch] as string | number | null), id);
  }
  moveOccurrences(
    event: OccurrenceEvent,
    where: string,
    params: (string | number)[],
    { error }: { error?: string | null } = {},
  ) {
    const { from, to } = occurrenceEvent(event);
    return this.db
      .prepare(
        `UPDATE schedule_occurrences SET status=?${error === undefined ? '' : ',error=?'} WHERE ${where} AND status IN (${from.map(() => '?').join(',')})`,
      )
      .run(to, ...(error === undefined ? [] : [error]), ...params, ...from).changes;
  }
  undo(key: string, before: ScheduleStateInput | null, expectedRevision: number | undefined) {
    return this.setState(key.slice('schedule:'.length), before, {
      expectedRevision,
      actor: 'undo',
    });
  }
  prepareChanges(changes: unknown) {
    return changeCards.prepareChanges(this, changes);
  }
  applyChanges(
    prepared: Pick<PreparedChange, 'scheduleId' | 'action' | 'revision' | 'before' | 'after'>[],
    options: { actor: string; reviewed: boolean },
  ) {
    return changeCards.applyChanges(this, prepared, options);
  }
  changeView(row: ChangeRow): ChangeCard {
    return changeCards.changeView(row);
  }
  changeProposals(
    chatId: string | null | undefined,
    options: { pending?: boolean } = {},
  ): ChangeCard[] {
    return changeCards.changeProposals(this, chatId, options);
  }
  proposeChanges(request: {
    chatId: string;
    requestKey: string;
    account: string;
    changes: unknown;
    note?: string | null;
  }): ChangeCard {
    return changeCards.proposeChanges(this, request);
  }
  decideChanges(answer: { id: string; approved: boolean; account: string }): ChangeCard {
    return changeCards.decideChanges(this, answer);
  }
  settleChange(id: string, status: ChangeStatus): boolean {
    return changeCards.settleChange(this, id, status);
  }
  snooze(id: string, minutes: number): Schedule {
    return snoozeSchedule(this, id, minutes);
  }
  skipNext(id: string): Schedule {
    return skipNextSchedule(this, id);
  }
  async tick(): Promise<void> {
    return tick(this);
  }
  disableFor(account: string, chatIds: Iterable<string>): Schedule[] {
    const chats = new Set(chatIds);
    const paused = this.list().filter(
      (s) => s.enabled && chats.has(s.chatId) && this.requesters?.schedule(s.id) === account,
    );
    for (const schedule of paused) this.patchSchedule(schedule.id, { enabled: 0 });
    return paused;
  }
  async close(): Promise<void> {
    this.closed = true;
    clearInterval(this.timer);
    while (this.busy) await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
