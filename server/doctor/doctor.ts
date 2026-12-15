import type { DatabaseSync } from 'node:sqlite';
import { classifyModelFailure, describeFailureKind } from '../models/index.ts';
import { WORKSPACE_OWNER } from '../access/index.ts';
import type { ChatRow, RunRow, Store } from '../store/index.ts';
import type { Privacy } from '../access/index.ts';
import type { ChatGroups } from '../conversation/index.ts';
import * as attempts from './doctor-attempts.ts';
import * as cases from './doctor-cases.ts';
import type { DoctorCaseRow } from './doctor-cases.ts';
import * as discovery from './doctor-discovery.ts';
import * as handoffs from './doctor-handoffs.ts';
import type { DoctorJudge } from './doctor-judge.ts';
import { LADDER, speedOf } from './doctor-ladder.ts';
import type { FailureSpeed } from './doctor-ladder.ts';
import type { DoctorNightly } from './doctor-nightly.ts';
import type { DoctorRetention } from './doctor-retention.ts';
import * as views from './doctor-views.ts';

export { MAX_ATTEMPTS, LIVE_WINDOW_MS, LADDER } from './doctor-ladder.ts';
export type { FailureSpeed } from './doctor-ladder.ts';
export { caseTransitions } from './doctor-cases.ts';
export type {
  CaseEnd,
  CaseEvent,
  CaseFields,
  CaseStatus,
  DoctorCaseRow,
  EventDetail,
  NewCase,
} from './doctor-cases.ts';
export type { FailedHandoff } from './doctor-handoffs.ts';
export { SUMMARY_DAYS } from './doctor-views.ts';
export type { CaseView } from './doctor-views.ts';

export type DoctorFailure = {
  kind: string;
  provider: string | null;
  speed: FailureSpeed | null;
  reason: string;
};
export type RetryState = { run: RunRow; asker: string };
export type DoctorHandoffs = {
  state(chat: ChatRow): RetryState | null | undefined;
  refusal(chat: ChatRow, account: string): string | null | undefined;
  toolsRan(chatId: string, run: RunRow): boolean;
  resend(chatId: string, options: { account: string; actionId: string }): Promise<unknown>;
};
type RecordedFailure = { kind: string; provider?: string | null };
export type DoctorOptions = {
  retryTurn: (
    chatId: string,
    options: { account: string; actionId: string; model: null; scope: 'once' },
  ) => Promise<unknown>;
  retryState: (chat: ChatRow) => RetryState | null | undefined;
  staleMessage: string;
  requesters?: unknown;
  privacy: Pick<Privacy, 'canSeeChat' | 'chatOwner' | 'canSendIn' | 'botOwner'>;
  groups?: ChatGroups | null;
  busy: (chatId: string) => boolean | Promise<boolean>;
  piStorage: {
    submissionByRequest(
      chatId: string,
      requestId: string,
      ctx: unknown,
    ): Promise<{ status?: string; detail?: string } | null | undefined>;
  };
  ctx?: unknown;
  failures?: (runId: string) => RecordedFailure | null | undefined;
  handoffs?: DoctorHandoffs | null;
  changed?: (chatId: string | null, account: string) => void;
  now?: () => number;
  ladder?: Record<FailureSpeed, readonly number[]>;
  tickMs?: number;
  scanMs?: number;
};

type Rest<Job> = Job extends (doctor: Doctor, ...rest: infer Parameters) => unknown
  ? Parameters
  : never;

export class Doctor {
  declare store: Store;
  declare db: DatabaseSync;
  declare retryTurn: DoctorOptions['retryTurn'];
  declare retryState: DoctorOptions['retryState'];
  declare staleMessage: string;
  declare requesters: unknown;
  declare privacy: DoctorOptions['privacy'];
  declare groups: DoctorOptions['groups'];
  declare busy: DoctorOptions['busy'];
  declare piStorage: DoctorOptions['piStorage'];
  declare ctx: unknown;
  declare failures: NonNullable<DoctorOptions['failures']>;
  declare handoffs: DoctorHandoffs | null;
  declare changed: NonNullable<DoctorOptions['changed']>;
  declare now: () => number;
  declare ladder: Record<FailureSpeed, readonly number[]>;
  declare closed: boolean;
  declare ticking: boolean;
  declare attempting: Set<string>;
  declare lastCheckAt: number | null;
  declare timer: NodeJS.Timeout;
  declare scanTimer: NodeJS.Timeout;
  declare judge: DoctorJudge | undefined;
  declare nightly: DoctorNightly | undefined;
  declare retention: DoctorRetention | undefined;
  constructor(
    store: Store,
    {
      retryTurn,
      retryState,
      staleMessage,
      requesters,
      privacy,
      groups,
      busy,
      piStorage,
      ctx,
      failures = () => null,
      handoffs = null,
      changed = () => {},
      now = Date.now,
      ladder = LADDER,
      tickMs = 5000,
      scanMs = 300_000,
    }: DoctorOptions,
  ) {
    Object.assign(this, {
      handoffs,
      store,
      db: store.db,
      retryTurn,
      retryState,
      staleMessage,
      requesters,
      privacy,
      groups,
      busy,
      piStorage,
      ctx,
      failures,
      changed,
      now,
      ladder,
    });
    this.closed = false;
    this.ticking = false;
    this.attempting = new Set();
    this.lastCheckAt = null;
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS doctor_cases (id TEXT PRIMARY KEY, chatId TEXT NOT NULL, account TEXT NOT NULL, status TEXT NOT NULL, kind TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0, nextAt INTEGER, runId TEXT NOT NULL, reason TEXT, created INTEGER NOT NULL, updated INTEGER NOT NULL, provider TEXT);
      CREATE INDEX IF NOT EXISTS doctor_cases_due ON doctor_cases(nextAt) WHERE status IN ('waiting','retrying');
      CREATE INDEX IF NOT EXISTS doctor_cases_run ON doctor_cases(runId);
      CREATE INDEX IF NOT EXISTS doctor_cases_chat ON doctor_cases(chatId, status);
      CREATE TABLE IF NOT EXISTS doctor_events (id INTEGER PRIMARY KEY, caseId TEXT, account TEXT NOT NULL, at INTEGER NOT NULL, type TEXT NOT NULL, detail TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS doctor_events_case ON doctor_events(caseId, id);
      CREATE TABLE IF NOT EXISTS doctor_settings (id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL);
      -- The id the page and API use for a case (D-UI-223): the case id is the failed run's id, which a chat the viewer can't see must not leak.
      -- A side table and a trigger, so the previous release's inserts into doctor_cases keep working and a rollback needs no step.
      CREATE TABLE IF NOT EXISTS doctor_case_refs (caseId TEXT PRIMARY KEY, ref TEXT NOT NULL UNIQUE);
      CREATE TRIGGER IF NOT EXISTS doctor_cases_ref AFTER INSERT ON doctor_cases BEGIN
        INSERT OR IGNORE INTO doctor_case_refs(caseId, ref) VALUES (NEW.id, lower(hex(randomblob(16)))); END;
      INSERT OR IGNORE INTO doctor_case_refs(caseId, ref) SELECT id, lower(hex(randomblob(16))) FROM doctor_cases WHERE id NOT IN (SELECT caseId FROM doctor_case_refs);
      CREATE INDEX IF NOT EXISTS runs_failed_created ON runs(created) WHERE status='failed';`);
    this.timer = setInterval(() => {
      void this.tick();
    }, tickMs);
    this.timer.unref();
    this.scanTimer = setInterval(() => {
      void this.scan().catch(() => {});
    }, scanMs);
    this.scanTimer.unref();
  }

  tx<Result>(work: () => Result): Result {
    if (this.db.isTransaction) return work();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  event(...args: Rest<typeof cases.event>) {
    return cases.event(this, ...args);
  }
  open(...args: Rest<typeof cases.open>) {
    return cases.open(this, ...args);
  }
  change(...args: Rest<typeof cases.change>) {
    return cases.change(this, ...args);
  }
  schedule(...args: Rest<typeof cases.schedule>) {
    return cases.schedule(this, ...args);
  }

  revision(): number {
    return (
      (
        this.db
          .prepare("SELECT MAX(id) AS revision FROM preference_audit WHERE setting='doctor'")
          .get() as { revision: number | null }
      ).revision || 0
    );
  }
  enabled(): boolean {
    const row = this.db.prepare('SELECT enabled FROM doctor_settings WHERE id=1').get() as
      | { enabled: number }
      | undefined;
    return row ? !!row.enabled : true;
  }
  settings() {
    return { enabled: this.enabled(), revision: this.revision() };
  }

  set(
    account: string,
    enabled: unknown,
    { expectedRevision, actor = 'human' }: { expectedRevision?: number; actor?: string } = {},
  ) {
    if (account !== WORKSPACE_OWNER) throw new Error('Not found.');
    if (typeof enabled !== 'boolean') throw new Error('Enabled is true or false.');
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision! < 0)
      throw new Error('Expected revision must be an integer.');
    const result = this.tx(() => {
      const saved = this.store.changePreference(
        'doctor',
        enabled,
        () => this.enabled(),
        (value) => {
          if (value) this.db.prepare('DELETE FROM doctor_settings WHERE id=1').run();
          else this.db.prepare('INSERT OR REPLACE INTO doctor_settings VALUES (1,0)').run();
        },
        { expectedRevision, actor },
      );
      this.event(null, account, 'switch', { enabled });
      if (!enabled)
        for (const row of this.db
          .prepare("SELECT * FROM doctor_cases WHERE status='waiting'")
          .all() as DoctorCaseRow[])
          this.change(row, 'switchOff', { status: 'off', nextAt: null }, 'switched_off');
      return saved;
    });
    if (enabled) void this.scan().catch(() => {});
    return { ...this.settings(), auditId: result.auditId };
  }

  async failureOf(chatId: string, run: Pick<RunRow, 'id' | 'requestId'>): Promise<DoctorFailure> {
    const recorded = this.failures(run.id);
    const kind = recorded?.kind ?? (await this.kindFromSubmission(chatId, run));
    const provider = recorded?.provider ?? null;
    return { kind, provider, speed: speedOf(kind), reason: describeFailureKind(kind, provider) };
  }
  async kindFromSubmission(chatId: string, run: Pick<RunRow, 'requestId'>): Promise<string> {
    const record = await this.piStorage.submissionByRequest(chatId, run.requestId, this.ctx);
    return record?.status === 'unanswered'
      ? classifyModelFailure({ stopReason: 'error', errorMessage: record.detail }).kind
      : 'unknown';
  }

  row(id: string): DoctorCaseRow | undefined {
    return this.db.prepare('SELECT * FROM doctor_cases WHERE id=?').get(id) as
      | DoctorCaseRow
      | undefined;
  }
  refOf(id: string): string | null {
    return (
      (
        this.db.prepare('SELECT ref FROM doctor_case_refs WHERE caseId=?').get(id) as
          | { ref: string }
          | undefined
      )?.ref ?? null
    );
  }
  rowByRef(ref: unknown): DoctorCaseRow | undefined {
    return this.db
      .prepare(
        'SELECT c.* FROM doctor_cases c JOIN doctor_case_refs r ON r.caseId=c.id WHERE r.ref=?',
      )
      .get(String(ref).slice(0, 100)) as DoctorCaseRow | undefined;
  }
  toolsRan(run: Pick<RunRow, 'id' | 'rootRunId'>): boolean {
    return (
      (run.id !== run.rootRunId &&
        !this.db
          .prepare(`SELECT 1 FROM doctor_cases c JOIN runs r ON r.id=c.runId
          WHERE r.id=? AND EXISTS (SELECT 1 FROM doctor_events e WHERE e.caseId=c.id
          AND e.type='run_started' AND json_extract(e.detail,'$.runId')=r.id)`)
          .get(run.id)) ||
      !!this.db
        .prepare(`SELECT 1 FROM run_tools t
      WHERE t.rootRunId=? AND NOT EXISTS (SELECT 1 FROM run_retry_safe_tools s WHERE s.taskId=t.taskId) LIMIT 1`)
        .get(run.rootRunId)
    );
  }
  resolved(chatId: string | null): boolean {
    return !!(
      this.db.prepare('SELECT resolved FROM conversation_life WHERE chatId=?').get(chatId) as
        | { resolved: number }
        | undefined
    )?.resolved;
  }
  delay(speed: FailureSpeed, attemptsDone: number): number {
    const steps = this.ladder[speed];
    return steps[Math.min(attemptsDone, steps.length - 1)] as number;
  }
  actionIdOf(row: Pick<DoctorCaseRow, 'id' | 'attempts'>): string {
    return `doctor-${row.id}-${row.attempts + 1}`;
  }
  isHandoff(chatId: string): boolean {
    return !!(
      this.db.prepare('SELECT parentId FROM chats WHERE id=?').get(chatId) as
        | { parentId: string | null }
        | undefined
    )?.parentId;
  }
  requestIdOf(row: Pick<DoctorCaseRow, 'id' | 'chatId' | 'attempts'>): string {
    return `${this.isHandoff(row.chatId) ? 'doctor-delegate' : 'retry-doctor'}-${row.id}-${row.attempts}`;
  }

  view(...args: Rest<typeof views.view>) {
    return views.view(this, ...args);
  }
  casesByLatestRun() {
    return views.casesByLatestRun(this);
  }
  glance(...args: Rest<typeof views.glance>) {
    return views.glance(this, ...args);
  }
  caseView(...args: Rest<typeof views.caseView>) {
    return views.caseView(this, ...args);
  }
  overview(...args: Rest<typeof views.overview>) {
    return views.overview(this, ...args);
  }
  detail(...args: Rest<typeof views.detail>) {
    return views.detail(this, ...args);
  }
  cutAudited(...args: Rest<typeof discovery.cutAudited>) {
    return discovery.cutAudited(this, ...args);
  }

  discover(...args: Rest<typeof discovery.discover>) {
    return discovery.discover(this, ...args);
  }
  scan(...args: Rest<typeof discovery.scan>) {
    return discovery.scan(this, ...args);
  }
  runEnded(...args: Rest<typeof discovery.runEnded>) {
    return discovery.runEnded(this, ...args);
  }
  recover(...args: Rest<typeof discovery.recover>) {
    return discovery.recover(this, ...args);
  }

  supersededHandoff(...args: Rest<typeof handoffs.supersededHandoff>) {
    return handoffs.supersededHandoff(this, ...args);
  }
  supersedeHandoffs(...args: Rest<typeof handoffs.supersedeHandoffs>) {
    return handoffs.supersedeHandoffs(this, ...args);
  }
  laterHandoff(...args: Rest<typeof handoffs.laterHandoff>) {
    return handoffs.laterHandoff(this, ...args);
  }
  failedHandoff(...args: Rest<typeof handoffs.failedHandoff>) {
    return handoffs.failedHandoff(this, ...args);
  }

  discoverHandoffsAround(...args: Rest<typeof handoffs.discoverHandoffsAround>) {
    return handoffs.discoverHandoffsAround(this, ...args);
  }
  handoffBlock(...args: Rest<typeof handoffs.handoffBlock>) {
    return handoffs.handoffBlock(this, ...args);
  }
  refusalEnd(...args: Rest<typeof handoffs.refusalEnd>) {
    return handoffs.refusalEnd(this, ...args);
  }
  discoverHandoff(...args: Rest<typeof handoffs.discoverHandoff>) {
    return handoffs.discoverHandoff(this, ...args);
  }

  end(...args: Rest<typeof cases.end>) {
    return cases.end(this, ...args);
  }
  skip(...args: Rest<typeof cases.skip>) {
    return cases.skip(this, ...args);
  }

  tick(...args: Rest<typeof attempts.tick>) {
    return attempts.tick(this, ...args);
  }
  check(...args: Rest<typeof attempts.check>) {
    return attempts.check(this, ...args);
  }
  attempt(...args: Rest<typeof attempts.attempt>) {
    return attempts.attempt(this, ...args);
  }
  defer(...args: Rest<typeof attempts.defer>) {
    return attempts.defer(this, ...args);
  }
  attemptThrew(...args: Rest<typeof attempts.attemptThrew>) {
    return attempts.attemptThrew(this, ...args);
  }
  settle(...args: Rest<typeof attempts.settle>) {
    return attempts.settle(this, ...args);
  }

  async close(): Promise<void> {
    this.closed = true;
    clearInterval(this.timer);
    clearInterval(this.scanTimer);
    while (this.ticking) await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
