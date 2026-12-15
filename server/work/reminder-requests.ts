import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Store } from '../store/index.ts';
import type { Automation, Schedule } from './schedules/automation.ts';
import type { TaskKey, Timestamp } from './units.ts';

export type ReminderSpec =
  | { type: 'interval'; minutes: number; time?: undefined }
  | { type: 'daily'; time: string; minutes?: undefined; timezone?: string | null };
export type ParsedReminder = { body: string; spec: ReminderSpec };

export function parseReminderRequest(value: unknown): ParsedReminder | null {
  if (typeof value !== 'string' || /[\r\n]/.test(value) || value.length > 4000) return null;
  const text = value.trim();
  if (
    /\b(?:do not|don't)\s+(?:activate|schedule|create|enable)|\b(?:only\s+(?:draft|prepare)|not yet|without activating)\b/i.test(
      text,
    )
  )
    return null;
  const prefix = /^(?:please\s+)?remind me\s+(?:to\s+)?(.+)$/i.exec(text)?.[1];
  if (!prefix) return null;
  const interval = /^(.+?)\s+every\s+(\d+)\s+minutes?[.!]?$/i.exec(prefix) as
    | [string, string, string]
    | null;
  if (interval) {
    if (/\bevery\s+\d+\s+minutes?\b|\b(?:every day|everyday|daily)\s+at\b/i.test(interval[1]))
      return null;
    const minutes = Number(interval[2]);
    return minutes >= 5 && minutes <= 525600
      ? { body: interval[1], spec: { type: 'interval', minutes } }
      : null;
  }
  const clock = '(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)?';
  const daily =
    new RegExp(`^(.+?)\\s+(?:every day|everyday|daily)\\s+at\\s+${clock}[.!]?$`, 'i').exec(
      prefix,
    ) ||
    new RegExp(`^(.+?)\\s+at\\s+${clock}\\s+(?:every day|everyday|daily)[.!]?$`, 'i').exec(prefix);
  const leadingTime =
    !daily &&
    new RegExp(`^(?:every day|everyday|daily)\\s+at\\s+${clock}\\s+to\\s+(.+?)[.!]?$`, 'i').exec(
      prefix,
    );
  const match = (daily ||
    (leadingTime && [
      leadingTime[0],
      leadingTime[4],
      leadingTime[1],
      leadingTime[2],
      leadingTime[3],
    ])) as [string, string, string, string | undefined, string | undefined] | false | null;
  if (!match) return null;
  if (
    /\b(?:every day|everyday|daily)\s+at\b|\bat\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/i.test(match[1])
  )
    return null;
  let hour = Number(match[2]);
  const minute = Number(match[3] || 0);
  const period = match[4]?.toLowerCase();
  if (minute > 59 || (period ? hour < 1 || hour > 12 : hour > 23 || match[3] === undefined))
    return null;
  if (period) hour = (hour % 12) + (period === 'pm' ? 12 : 0);
  return {
    body: match[1],
    spec: {
      type: 'daily',
      time: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    },
  };
}

export const reminderTransitions = Object.freeze({
  pending: Object.freeze({ schedule: 'scheduled', cancel: 'cancelled' }),
  scheduled: Object.freeze({}),
  cancelled: Object.freeze({}),
});
export type ReminderStatus = keyof typeof reminderTransitions;
export type ReminderEvent = keyof typeof reminderTransitions.pending;
export function reminderReadiness(
  spec: Pick<ReminderSpec, 'type'>,
  timezone: string | null | undefined,
): 'needs_timezone' | 'ready' {
  return spec.type === 'daily' && !timezone ? 'needs_timezone' : 'ready';
}
type ReminderMove = { from: ReminderStatus[]; to: ReminderStatus };
function reminderEvent(event: ReminderEvent): ReminderMove {
  const from = Object.entries(reminderTransitions)
    .filter(([, events]) => event in events)
    .map(([status]) => status) as ReminderStatus[];
  const to = new Set(
    from.map(
      (status) =>
        (reminderTransitions[status] as Partial<Record<ReminderEvent, ReminderStatus>>)[event],
    ),
  );
  if (to.size !== 1) throw new Error(`Unknown reminder event: ${event}.`);
  return { from, to: [...to][0]! };
}
type RunOriginRow = {
  runId: string;
  source: string;
  inputHash: string;
  words: string;
  tokenName: string | null;
};
type ReminderRequestRow = {
  runId: string;
  chatId: string;
  body: string;
  spec: string;
  status: ReminderStatus;
  scheduleId: string | null;
  created: Timestamp;
};
export type ReminderAnswer = {
  status: 'removed' | 'scheduled' | 'paused';
  schedule: Schedule | null;
  notice: string;
};
export type RequestWords = { words: 'token'; tokenName: string | null } | { words: 'person' };
export type TimezoneCards = {
  request(card: {
    chatId: string;
    requestId: string;
    schedule: { prompt: string; time: string | undefined };
    reminderRequestId?: string;
  }): { status: string };
};

export class ReminderRequests {
  declare store: Store;
  declare db: DatabaseSync;
  declare automation: Pick<Automation, 'list' | 'create' | 'requesters'>;
  constructor(store: Store, automation: Pick<Automation, 'list' | 'create' | 'requesters'>) {
    this.store = store;
    this.db = store.db;
    this.automation = automation;
    this.db.exec(`CREATE TABLE IF NOT EXISTS run_origins (
      runId TEXT PRIMARY KEY, source TEXT NOT NULL, inputHash TEXT NOT NULL
    ); CREATE TABLE IF NOT EXISTS reminder_requests (
      runId TEXT PRIMARY KEY, chatId TEXT NOT NULL, body TEXT NOT NULL, spec TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', scheduleId TEXT, created INTEGER NOT NULL
    )`);
    const columns = (
      this.db.prepare('PRAGMA table_info(run_origins)').all() as { name: string }[]
    ).map((column) => column.name);
    if (!columns.includes('words'))
      this.db.exec("ALTER TABLE run_origins ADD COLUMN words TEXT NOT NULL DEFAULT 'person'");
    if (!columns.includes('tokenName'))
      this.db.exec('ALTER TABLE run_origins ADD COLUMN tokenName TEXT');
  }
  record(
    run: { id: string; chatId: string },
    content: string,
    source = 'internal',
    { words = 'person', tokenName = null }: { words?: string; tokenName?: string | null } = {},
  ): void {
    if (!['owner', 'internal', 'reminder', 'helper'].includes(source))
      throw new Error('Unknown request source.');
    if (
      !['person', 'token'].includes(words) ||
      (words === 'token') !== (typeof tokenName === 'string' && tokenName.length > 0)
    )
      throw new Error('A token message names its token.');
    const hash = createHash('sha256').update(content).digest('hex');
    const previous = this.db.prepare('SELECT * FROM run_origins WHERE runId=?').get(run.id) as
      | RunOriginRow
      | undefined;
    if (previous) {
      if (previous.inputHash !== hash || previous.source !== source || previous.words !== words)
        throw new Error('A replayed request changed its content or source.');
      return;
    }
    this.db
      .prepare('INSERT INTO run_origins(runId,source,inputHash,words,tokenName) VALUES (?,?,?,?,?)')
      .run(run.id, source, hash, words, tokenName);
    const parsed = source === 'owner' && words === 'person' ? parseReminderRequest(content) : null;
    if (parsed)
      this.db
        .prepare('INSERT INTO reminder_requests(runId,chatId,body,spec,created) VALUES (?,?,?,?,?)')
        .run(run.id, run.chatId, parsed.body, JSON.stringify(parsed.spec), Date.now());
  }
  current(chatId: string): ReminderRequestRow | null | undefined {
    const run = this.store.run(chatId);
    return run
      ? (this.db
          .prepare('SELECT * FROM reminder_requests WHERE runId=? AND chatId=?')
          .get(run.id, chatId) as ReminderRequestRow | undefined)
      : null;
  }
  ownWords(runId: unknown): boolean {
    const row =
      typeof runId === 'string'
        ? (this.db.prepare('SELECT source, words FROM run_origins WHERE runId=?').get(runId) as
            | Pick<RunOriginRow, 'source' | 'words'>
            | undefined)
        : null;
    return row?.source === 'owner' && row.words === 'person';
  }
  words(runId: unknown): RequestWords {
    const row =
      typeof runId === 'string'
        ? (this.db.prepare('SELECT words, tokenName FROM run_origins WHERE runId=?').get(runId) as
            | Pick<RunOriginRow, 'words' | 'tokenName'>
            | undefined)
        : null;
    return row?.words === 'token'
      ? { words: 'token', tokenName: row.tokenName }
      : { words: 'person' };
  }
  tokenRuns(chatId: string): { runId: string; name: string }[] {
    return this.db
      .prepare(
        "SELECT r.id AS runId, o.tokenName AS name FROM runs r JOIN run_origins o ON o.runId=r.rootRunId WHERE r.chatId=? AND o.words='token'",
      )
      .all(chatId) as { runId: string; name: string }[];
  }
  tokenOf(runId: unknown): string | null {
    return (
      (typeof runId === 'string' &&
        (
          this.db
            .prepare("SELECT tokenName FROM run_origins WHERE runId=? AND words='token'")
            .get(runId) as Pick<RunOriginRow, 'tokenName'> | undefined
        )?.tokenName) ||
      null
    );
  }
  notificationOnly(chatId: string): boolean {
    const run = this.store.run(chatId);
    return (
      !!run &&
      this.db.prepare('SELECT source FROM run_origins WHERE runId=?').get(run.id)?.source ===
        'reminder'
    );
  }
  isOccurrence(id: string): boolean {
    return !!this.db
      .prepare(
        'SELECT 1 FROM schedule_occurrences o JOIN reminder_requests r ON r.scheduleId=o.scheduleId WHERE o.id=?',
      )
      .get(id);
  }
  list(chatId: string | null | undefined) {
    if (!chatId) return [];
    this.store.chat(chatId);
    const schedules = new Map(this.automation.list().map((s) => [s.id, s] as const));
    return (
      this.db
        .prepare(
          'SELECT * FROM reminder_requests WHERE chatId=? ORDER BY created DESC,rowid DESC LIMIT 50',
        )
        .all(chatId) as ReminderRequestRow[]
    ).map((row) => ({
      ...row,
      spec: JSON.parse(row.spec) as ReminderSpec,
      schedule: schedules.get(row.scheduleId as string) || null,
    }));
  }
  fulfill(
    chatId: string,
    args: { type?: unknown; time?: unknown; minutes?: unknown },
    taskId: TaskKey,
    cards: TimezoneCards,
  ) {
    const row = this.current(chatId);
    if (!row) return null;
    if (row.status === 'cancelled') throw new Error('This reminder request was cancelled.');
    const spec = JSON.parse(row.spec) as ReminderSpec;
    if (
      args.type !== spec.type ||
      (spec.type === 'daily' ? args.time !== spec.time : args.minutes !== spec.minutes)
    ) {
      throw new Error(
        'Use the exact requested time for this reminder; a model cannot substitute another schedule.',
      );
    }
    if (reminderReadiness(spec, this.store.settings().timezone) === 'needs_timezone') {
      const card = cards.request({
        chatId,
        requestId: `setting-${taskId}`,
        schedule: { prompt: `Reminder: ${row.body}`, time: spec.time },
        reminderRequestId: row.runId,
      });
      return {
        ...card,
        status: 'needs_input',
        notice:
          'Choose the missing timezone here. Save & continue schedules the reminder already requested; no second schedule approval is needed.',
      };
    }
    return this.complete(row.runId);
  }
  complete(
    id: string,
    { inTransaction = false }: { inTransaction?: boolean } = {},
  ): ReminderAnswer {
    if (!inTransaction) this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.db
        .prepare(
          "SELECT r.* FROM reminder_requests r JOIN run_origins o ON o.runId=r.runId WHERE r.runId=? AND o.source='owner'",
        )
        .get(id) as ReminderRequestRow | undefined;
      if (!row || row.status === 'cancelled') throw new Error('No valid owner reminder request.');
      const spec = JSON.parse(row.spec) as ReminderSpec;
      if (spec.type === 'daily') {
        spec.timezone = this.store.settings().timezone;
        if (reminderReadiness(spec, spec.timezone) === 'needs_timezone')
          throw new Error('Choose the workspace timezone first.');
      }
      const prompt = `Reminder: ${row.body}`;
      const botId = this.store.chat(row.chatId).botId;
      let schedule = row.scheduleId
        ? this.automation.list().find((s) => s.id === row.scheduleId)
        : null;
      if (!schedule && row.scheduleId) {
        if (!inTransaction) this.db.exec('COMMIT');
        return {
          status: 'removed',
          schedule: null,
          notice:
            'The person removed this reminder. A retry does not bring it back. Do not schedule it again or claim it is active.',
        };
      }
      if (!schedule) {
        const directIds = new Set(
          (
            this.db
              .prepare('SELECT scheduleId FROM reminder_requests WHERE scheduleId IS NOT NULL')
              .all() as { scheduleId: string }[]
          ).map((r) => r.scheduleId),
        );
        schedule = this.automation
          .list()
          .find(
            (s) =>
              directIds.has(s.id) &&
              s.enabled &&
              s.botId === botId &&
              s.prompt === prompt &&
              JSON.stringify(s.spec) === JSON.stringify(spec),
          );
        schedule ||= this.automation.create(
          { chatId: row.chatId, prompt, spec },
          { account: this.automation.requesters?.run(row.runId) },
        );
        this.moveReminder('schedule', 'runId=?', [id], { scheduleId: schedule.id });
        this.store.log(
          row.chatId,
          'reminder',
          'Scheduled the reminder explicitly requested by the owner. Pause or undo is available in this conversation and Tasks.',
        );
      }
      if (!inTransaction) this.db.exec('COMMIT');
      return {
        status: schedule.enabled ? 'scheduled' : 'paused',
        schedule,
        notice: schedule.enabled
          ? 'The requested reminder is scheduled; do not ask the user to approve it again. State its time/timezone and offer Pause or Undo. It delivers only a message in Botroom, not push/email or other actions.'
          : 'This requested reminder was paused. A retry does not resume it. Do not ask for another approval or claim it is active.',
      };
    } catch (error) {
      if (!inTransaction) this.db.exec('ROLLBACK');
      throw error;
    }
  }
  moveReminder(
    event: ReminderEvent,
    where: string,
    params: string[],
    { scheduleId }: { scheduleId?: string } = {},
  ) {
    const { from, to } = reminderEvent(event);
    return this.db
      .prepare(
        `UPDATE reminder_requests SET status=?${scheduleId === undefined ? '' : ',scheduleId=?'} WHERE ${where} AND status IN (${from.map(() => '?').join(',')})`,
      )
      .run(to, ...(scheduleId === undefined ? [] : [scheduleId]), ...params, ...from).changes;
  }
  cancelChat(chatId: string): void {
    this.moveReminder('cancel', 'chatId=?', [chatId]);
  }
  cancel(id: string): void {
    this.moveReminder('cancel', 'runId=?', [id]);
  }
}
