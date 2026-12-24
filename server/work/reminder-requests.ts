import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Store } from '../store/index.ts';
import type { Automation, Schedule } from './schedules/automation.ts';
import type { ScheduleSpec } from './schedules/schedule-spec.ts';
import type { TaskKey, Timestamp } from './units.ts';

export type ReminderSpec =
  | { type: 'interval'; minutes: number; time?: undefined }
  | { type: 'daily'; time: string; minutes?: undefined; timezone?: string | null };
export type ParsedReminder = { body: string; spec: ReminderSpec };

const HOLD =
  /\b(?:do not|don['’]t)\s+(?:activate|schedule|create|enable)|\b(?:only\s+(?:draft|prepare)|not yet|without activating)\b/i;

export type ScheduleIntent = 'reminder' | 'schedule';
const NO_REMINDER = /\b(?:do not|don['’]t|never|stop)\s+remind/i;
const REMINDER =
  /\bremind\s+(?:me|us)\b|\b(?:set|add|create|make|schedule|need|want)\b[^.?!\n]{0,40}\breminders?\b/i;
const DAY =
  '(?:day|week|weekday|weekend|month|morning|afternoon|evening|night|hour|minute|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?s?';
const SCHEDULE = new RegExp(
  `\\b(?:schedule|every\\s*(?:other\\s+)?(?:\\d+\\s+)?${DAY}|daily|weekly|monthly|hourly|tomorrow|tonight|later|in\\s+(?:\\d+|an?)\\s+${DAY}|at\\s+\\d{1,2}|(?:on|next)\\s+${DAY})\\b`,
  'i',
);
const AGREED =
  /^(?:yes|yep|yeah|ok|okay|sure|go ahead|do it|please do|sounds good)\b[^?\n]{0,60}$/i;

export function scheduleIntent(value: unknown): ScheduleIntent | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (HOLD.test(text) || NO_REMINDER.test(text)) return null;
  if (REMINDER.test(text)) return 'reminder';
  return SCHEDULE.test(text) || AGREED.test(text) ? 'schedule' : null;
}

export function parseReminderRequest(value: unknown): ParsedReminder | null {
  if (typeof value !== 'string' || /[\r\n]/.test(value) || value.length > 4000) return null;
  const text = value.trim();
  if (HOLD.test(text)) return null;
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
  kind: ScheduleIntent;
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
    if (!columns.includes('scheduleIntent'))
      this.db.exec('ALTER TABLE run_origins ADD COLUMN scheduleIntent TEXT');
    const requestColumns = this.db.prepare('PRAGMA table_info(reminder_requests)').all() as {
      name: string;
    }[];
    if (!requestColumns.some((column) => column.name === 'kind'))
      this.db.exec(
        "ALTER TABLE reminder_requests ADD COLUMN kind TEXT NOT NULL DEFAULT 'reminder'",
      );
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
    const own = source === 'owner' && words === 'person';
    this.db
      .prepare(
        'INSERT INTO run_origins(runId,source,inputHash,words,tokenName,scheduleIntent) VALUES (?,?,?,?,?,?)',
      )
      .run(run.id, source, hash, words, tokenName, own ? scheduleIntent(content) : null);
    const parsed = own ? parseReminderRequest(content) : null;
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
        "SELECT 1 FROM schedule_occurrences o JOIN reminder_requests r ON r.scheduleId=o.scheduleId WHERE o.id=? AND r.kind='reminder' AND NOT EXISTS (SELECT 1 FROM schedules s WHERE s.id=o.scheduleId AND json_extract(s.spec,'$.script') IS NOT NULL)",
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
  intent(rootRunId: unknown): ScheduleIntent | null {
    const row =
      typeof rootRunId === 'string'
        ? (this.db
            .prepare(
              "SELECT scheduleIntent FROM run_origins WHERE runId=? AND source='owner' AND words='person'",
            )
            .get(rootRunId) as { scheduleIntent: ScheduleIntent | null } | undefined)
        : null;
    return row?.scheduleIntent ?? null;
  }
  scheduleAsked(
    chatId: string,
    { prompt, spec, kind }: { prompt: string; spec: ScheduleSpec; kind: ScheduleIntent },
  ): ReminderAnswer {
    const root = this.store.run(chatId)?.rootRunId;
    if (!root || !this.intent(root)) throw new Error('The person did not ask for a schedule here.');
    const saved = JSON.stringify(spec);
    const id = `${root}:${createHash('sha256')
      .update(JSON.stringify([kind, prompt, saved]))
      .digest('hex')
      .slice(0, 16)}`;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const prior = this.db
        .prepare('SELECT scheduleId FROM reminder_requests WHERE runId=? AND chatId=?')
        .get(id, chatId) as Pick<ReminderRequestRow, 'scheduleId'> | undefined;
      let schedule = prior
        ? (this.automation.list().find((s) => s.id === prior.scheduleId) ?? null)
        : null;
      if (!prior) {
        schedule = this.automation.create(
          { chatId, prompt, spec },
          { account: this.automation.requesters?.run(root) },
        );
        this.db
          .prepare(
            'INSERT INTO reminder_requests(runId,chatId,body,spec,kind,created) VALUES (?,?,?,?,?,?)',
          )
          .run(id, chatId, prompt, saved, kind, Date.now());
        this.moveReminder('schedule', 'runId=?', [id], { scheduleId: schedule.id });
        this.store.log(
          chatId,
          'reminder',
          `Saved the ${kind} the person asked for. Pause or undo is available in this conversation.`,
        );
      }
      this.db.exec('COMMIT');
      if (!schedule)
        return {
          status: 'removed',
          schedule: null,
          notice:
            'The person removed this schedule. A retry does not bring it back. Do not schedule it again or claim it is active.',
        };
      return {
        status: schedule.enabled ? 'scheduled' : 'paused',
        schedule,
        notice: schedule.enabled
          ? `Saved and active. The person already asked for it: do not ask them to approve or confirm it. Say in one sentence what happens and when, with the timezone. ${
              kind === 'reminder'
                ? 'It posts the reminder text in Botroom and cannot run tools, send email or act.'
                : 'delivery' in spec && spec.delivery === 'call'
                  ? 'It rings their iPhone at that time when Calls are turned on.'
                  : 'The result appears in Botroom.'
            }`
          : 'The person paused this schedule. A retry does not resume it. Do not ask for approval or claim it is active.',
      };
    } catch (error) {
      this.db.exec('ROLLBACK');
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
