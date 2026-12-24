import { randomInt } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { accumulateLabels } from '../../trust/index.ts';
import type { RunLabels } from '../../store/index.ts';
import type { JournaledCall, LiveScriptRun, ScriptJournal } from '../../tools/index.ts';
import type { ScheduleRunRow } from '../schedules/schedule-runs.ts';

const LIVE = ['running', 'waiting'] as const;
export const scriptRunTransitions = Object.freeze({
  resume: Object.freeze({ from: LIVE, to: 'running' }),
  park: Object.freeze({ from: ['running'] as const, to: 'waiting' }),
  finish: Object.freeze({ from: ['running'] as const, to: 'finished' }),
  fail: Object.freeze({ from: ['running'] as const, to: 'failed' }),
  cancel: Object.freeze({ from: LIVE, to: 'cancelled' }),
});
export type ScriptRunEvent = keyof typeof scriptRunTransitions;
export type ScriptRunStatus = (typeof scriptRunTransitions)[ScriptRunEvent]['to'];

const KEEP_MS = 14 * 86_400_000;
const MAX_PENDING_EVENTS = 100;
const MAX_EVENT_BYTES = 16_384;

export type ScriptRunRow = {
  occurrenceId: string;
  scheduleId: string;
  botId: string;
  chatId: string;
  taskChatId: string;
  account: string;
  scriptId: string;
  name: string;
  version: number;
  code: string;
  inputJson: string;
  stateJson: string;
  labels: string | null;
  startedAt: number;
  seed: number;
  status: ScriptRunStatus;
  segment: number;
  activeMs: number;
  firstRunId: string | null;
  lastRunId: string | null;
  wakeAt: number | null;
  resultJson: string | null;
  error: string | null;
  updated: number;
};
type Column = string | number | null;
type NewScriptRun = {
  scriptId: string;
  name: string;
  version: number;
  code: string;
  input: Record<string, unknown>;
  state: unknown;
  labels: RunLabels | null;
};

export class ScriptRunStore {
  declare db: DatabaseSync;
  declare now: () => number;
  constructor(db: DatabaseSync, { now = Date.now }: { now?: () => number } = {}) {
    this.db = db;
    this.now = now;
    db.exec(`CREATE TABLE IF NOT EXISTS script_runs (
      occurrenceId TEXT PRIMARY KEY, scheduleId TEXT NOT NULL, botId TEXT NOT NULL, chatId TEXT NOT NULL,
      taskChatId TEXT NOT NULL, account TEXT NOT NULL, scriptId TEXT NOT NULL, name TEXT NOT NULL,
      version INTEGER NOT NULL, code TEXT NOT NULL, inputJson TEXT NOT NULL, stateJson TEXT NOT NULL,
      labels TEXT, startedAt INTEGER NOT NULL, seed INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'running',
      segment INTEGER NOT NULL DEFAULT 0, activeMs INTEGER NOT NULL DEFAULT 0, firstRunId TEXT,
      lastRunId TEXT, wakeAt INTEGER, resultJson TEXT, error TEXT, updated INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS script_runs_live ON script_runs(status, wakeAt);
    CREATE INDEX IF NOT EXISTS script_runs_script ON script_runs(botId, account, name, startedAt);
    CREATE TABLE IF NOT EXISTS script_calls (
      occurrenceId TEXT NOT NULL, id INTEGER NOT NULL, botId TEXT NOT NULL, chatId TEXT NOT NULL,
      kind TEXT NOT NULL, name TEXT NOT NULL, args TEXT NOT NULL, dueAt INTEGER, seq INTEGER,
      at INTEGER, outcome TEXT, PRIMARY KEY (occurrenceId, id)
    );
    CREATE TABLE IF NOT EXISTS script_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, occurrenceId TEXT NOT NULL, botId TEXT NOT NULL,
      chatId TEXT NOT NULL, event TEXT NOT NULL, dataJson TEXT NOT NULL, at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS script_events_run ON script_events(occurrenceId, event);
    CREATE TRIGGER IF NOT EXISTS script_runs_removed AFTER DELETE ON script_runs BEGIN
      DELETE FROM script_calls WHERE occurrenceId=OLD.occurrenceId;
      DELETE FROM script_events WHERE occurrenceId=OLD.occurrenceId;
    END;
    CREATE TRIGGER IF NOT EXISTS script_runs_bot_delete AFTER DELETE ON bots BEGIN
      DELETE FROM script_runs WHERE botId=OLD.id;
    END;`);
  }

  get(occurrenceId: string): ScriptRunRow | undefined {
    return this.db.prepare('SELECT * FROM script_runs WHERE occurrenceId=?').get(occurrenceId) as
      | ScriptRunRow
      | undefined;
  }

  create(schedule: ScheduleRunRow, run: NewScriptRun): ScriptRunRow {
    const at = this.now();
    this.db
      .prepare(
        "DELETE FROM script_runs WHERE botId=? AND account=? AND name=? AND updated<? AND status NOT IN ('running','waiting')",
      )
      .run(schedule.botId, schedule.account, run.name, at - KEEP_MS);
    this.db
      .prepare(
        `INSERT INTO script_runs(occurrenceId,scheduleId,botId,chatId,taskChatId,account,scriptId,name,version,code,inputJson,stateJson,labels,startedAt,seed,updated)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        schedule.requestId,
        schedule.scheduleId,
        schedule.botId,
        schedule.deliveryChatId,
        schedule.taskChatId,
        schedule.account,
        run.scriptId,
        run.name,
        run.version,
        run.code,
        JSON.stringify(run.input),
        JSON.stringify(run.state ?? null),
        run.labels && JSON.stringify(run.labels),
        at,
        randomInt(2 ** 32),
        at,
      );
    return this.get(schedule.requestId)!;
  }

  move(occurrenceId: string, event: ScriptRunEvent, set: Record<string, Column> = {}): boolean {
    const { from, to } = scriptRunTransitions[event];
    const values = { ...set, updated: this.now() };
    const moved =
      this.db
        .prepare(
          `UPDATE script_runs SET status=?,${Object.keys(values)
            .map((column) => `${column}=?`)
            .join(',')} WHERE occurrenceId=? AND status IN (${from.map(() => '?').join(',')})`,
        )
        .run(to, ...Object.values(values), occurrenceId, ...from).changes === 1;
    if (moved && event !== 'resume' && event !== 'park') {
      this.db
        .prepare("UPDATE script_runs SET code='',stateJson='null',wakeAt=NULL WHERE occurrenceId=?")
        .run(occurrenceId);
      this.db.prepare('DELETE FROM script_calls WHERE occurrenceId=?').run(occurrenceId);
      this.db.prepare('DELETE FROM script_events WHERE occurrenceId=?').run(occurrenceId);
    }
    return moved;
  }

  cancelStopped(): void {
    const stopped = this.db
      .prepare(
        `SELECT occurrenceId FROM script_runs s WHERE status IN ('running','waiting')
         AND NOT EXISTS (SELECT 1 FROM schedule_runs r WHERE r.requestId=s.occurrenceId AND r.status='prepared')`,
      )
      .all() as Pick<ScriptRunRow, 'occurrenceId'>[];
    for (const { occurrenceId } of stopped) this.move(occurrenceId, 'cancel');
  }

  openFor(botId: string, account: string, name?: string): ScriptRunRow[] {
    this.cancelStopped();
    return this.db
      .prepare(
        `SELECT * FROM script_runs WHERE botId=? AND account=? AND (? IS NULL OR name=?)
         AND status IN ('running','waiting') ORDER BY startedAt`,
      )
      .all(botId, account, name ?? null, name ?? null) as ScriptRunRow[];
  }

  openIn(chatId: string): Pick<ScriptRunRow, 'occurrenceId' | 'taskChatId'>[] {
    return this.db
      .prepare(
        "SELECT occurrenceId,taskChatId FROM script_runs WHERE chatId=? AND status IN ('running','waiting')",
      )
      .all(chatId) as Pick<ScriptRunRow, 'occurrenceId' | 'taskChatId'>[];
  }

  unsettled(): ScriptRunRow[] {
    this.cancelStopped();
    return this.db
      .prepare(
        `SELECT s.* FROM script_runs s JOIN schedule_runs r ON r.requestId=s.occurrenceId
         WHERE r.status='prepared' ORDER BY s.wakeAt`,
      )
      .all() as ScriptRunRow[];
  }

  live(botId: string, account: string): LiveScriptRun[] {
    const live = new Map<string, LiveScriptRun>();
    for (const row of this.openFor(botId, account))
      live.set(row.name, {
        name: row.name,
        status: row.status === 'waiting' ? 'waiting' : 'running',
        startedAt: row.startedAt,
        wakeAt: row.status === 'waiting' ? row.wakeAt : null,
        waitingFor: [
          ...new Set([
            ...(live.get(row.name)?.waitingFor ?? []),
            ...(
              this.db
                .prepare(
                  "SELECT DISTINCT name FROM script_calls WHERE occurrenceId=? AND kind='event' AND seq IS NULL ORDER BY id",
                )
                .all(row.occurrenceId) as { name: string }[]
            ).map((call) => call.name),
          ]),
        ],
      });
    return [...live.values()];
  }

  addEvent(row: ScriptRunRow, event: string, data: unknown, labels: RunLabels | null = null): void {
    const dataJson = JSON.stringify(data ?? {});
    if (Buffer.byteLength(dataJson, 'utf8') > MAX_EVENT_BYTES)
      throw new Error(`Event data exceeds the ${MAX_EVENT_BYTES}-byte limit.`);
    const { n } = this.db
      .prepare('SELECT COUNT(*) AS n FROM script_events WHERE occurrenceId=?')
      .get(row.occurrenceId) as { n: number };
    if (n >= MAX_PENDING_EVENTS)
      throw new Error(`This run already has ${MAX_PENDING_EVENTS} events that it has not read.`);
    this.db
      .prepare(
        'INSERT INTO script_events(occurrenceId,botId,chatId,event,dataJson,at) VALUES (?,?,?,?,?,?)',
      )
      .run(row.occurrenceId, row.botId, row.chatId, event, dataJson, this.now());
    if (labels)
      this.db
        .prepare('UPDATE script_runs SET labels=? WHERE occurrenceId=?')
        .run(
          JSON.stringify(
            accumulateLabels(row.labels ? JSON.parse(row.labels) : null, labels, this.now()),
          ),
          row.occurrenceId,
        );
  }

  eventReady(occurrenceId: string): boolean {
    return !!this.db
      .prepare(
        `SELECT 1 FROM script_events e JOIN script_calls c ON c.occurrenceId=e.occurrenceId
         AND c.kind='event' AND c.name=e.event AND c.seq IS NULL WHERE e.occurrenceId=? LIMIT 1`,
      )
      .get(occurrenceId);
  }

  journal(row: ScriptRunRow, tx: <T>(work: () => T) => T): ScriptJournal {
    const settle = this.db.prepare(
      'UPDATE script_calls SET seq=?,at=?,outcome=? WHERE occurrenceId=? AND id=? AND seq IS NULL',
    );
    return {
      calls: () =>
        this.db
          .prepare(
            'SELECT id,kind,name,args,dueAt,seq,at,outcome FROM script_calls WHERE occurrenceId=? ORDER BY id',
          )
          .all(row.occurrenceId) as JournaledCall[],
      record: (call) => {
        const { changes } = this.db
          .prepare(
            `INSERT INTO script_calls(occurrenceId,id,botId,chatId,kind,name,args,dueAt)
             SELECT ?,?,?,?,?,?,?,? WHERE EXISTS (
               SELECT 1 FROM script_runs s JOIN schedule_runs r ON r.requestId=s.occurrenceId
               WHERE s.occurrenceId=? AND s.status='running' AND r.status='prepared')`,
          )
          .run(
            row.occurrenceId,
            call.id,
            row.botId,
            row.chatId,
            call.kind,
            call.name,
            call.args,
            call.dueAt,
            row.occurrenceId,
          );
        if (!changes) throw new Error('This script run stopped.');
      },
      settle: (id, seq, at, outcome) => {
        settle.run(seq, at, outcome, row.occurrenceId, id);
      },
      takeEvent: (id, name, seq, at) =>
        tx(() => {
          const event = this.db
            .prepare(
              'DELETE FROM script_events WHERE id=(SELECT MIN(id) FROM script_events WHERE occurrenceId=? AND event=?) RETURNING dataJson',
            )
            .get(row.occurrenceId, name) as { dataJson: string } | undefined;
          if (!event) return null;
          const outcome = `{"ok":true,"value":${event.dataJson}}`;
          settle.run(seq, at, outcome, row.occurrenceId, id);
          return outcome;
        }),
    };
  }
}
