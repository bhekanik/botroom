import type { DatabaseSync } from 'node:sqlite';
import type { Timestamp } from './units.ts';
import { CompletionBriefs, type CompletionBrief } from './completion-briefs.ts';

export type FollowThroughRow = {
  sourceRunId: string;
  chatId: string;
  rootRunId: string;
  account: string;
  scope: string;
  stopEpoch: number;
  status: string;
  created: Timestamp;
  reason: 'continue' | 'missing_outcome' | 'nudge';
};
export type PrivateAdmission = Omit<FollowThroughRow, 'status' | 'created' | 'reason'>;
export type SliceCause = 'deadline' | 'budget' | 'restart';
type FollowThroughEntry = PrivateAdmission;
const ROW =
  "SELECT f.*,COALESCE(m.reason,'continue') AS reason FROM run_follow_through f LEFT JOIN run_follow_through_meta m ON m.sourceRunId=f.sourceRunId";

export class FollowThroughs {
  afterWrite?: (sourceRunId: string) => void;
  onBlocked?: (sourceRunId: string) => void;
  declare db: DatabaseSync;
  private briefs: CompletionBriefs;
  private current?: (admission: PrivateAdmission) => boolean;
  constructor(db: DatabaseSync, current?: (admission: PrivateAdmission) => boolean) {
    this.db = db;
    this.current = current;
    db.exec(`CREATE TABLE IF NOT EXISTS run_follow_through (
      sourceRunId TEXT PRIMARY KEY, chatId TEXT NOT NULL, rootRunId TEXT NOT NULL, account TEXT NOT NULL, scope TEXT NOT NULL,
      stopEpoch INTEGER NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS run_follow_through_pending ON run_follow_through(status, created);
      CREATE TABLE IF NOT EXISTS run_follow_through_meta (
        sourceRunId TEXT PRIMARY KEY REFERENCES run_follow_through(sourceRunId) ON DELETE CASCADE, reason TEXT NOT NULL)`);
    db.exec(`CREATE TABLE IF NOT EXISTS run_follow_through_slices (
      sourceRunId TEXT PRIMARY KEY REFERENCES run_follow_through(sourceRunId) ON DELETE CASCADE,
      cause TEXT NOT NULL CHECK(cause IN ('deadline','budget','restart')))`);
    this.briefs = new CompletionBriefs(db);
  }
  original(runId: string): PrivateAdmission | null {
    const run = this.db.prepare('SELECT rootRunId,chatId FROM runs WHERE id=?').get(runId);
    if (!run) return null;
    const original = this.snapshot(String(run.rootRunId));
    return original && original.sourceRunId === original.rootRunId && original.chatId === run.chatId
      ? original
      : null;
  }
  assertCurrent(admission: PrivateAdmission): void {
    const original = this.original(admission.sourceRunId);
    if (
      !original ||
      original.rootRunId !== admission.rootRunId ||
      original.chatId !== admission.chatId ||
      original.account !== admission.account ||
      original.scope !== admission.scope ||
      original.stopEpoch !== admission.stopEpoch ||
      !this.current?.(original)
    )
      throw Object.assign(
        new Error('The original private request stopped or its conversation access changed.'),
        { code: 'original_private_admission_changed' },
      );
  }
  inherit(runId: string): void {
    const original = this.original(runId);
    if (!original) throw new Error('The original private admission is unavailable.');
    this.assertCurrent(original);
    this.observe({ ...original, sourceRunId: runId });
  }
  saveCompletionBrief(runId: string, steeringVersion: number, brief: CompletionBrief): void {
    const original = this.original(runId);
    if (!original) throw new Error('The prepared request has no original private admission.');
    this.assertCurrent(original);
    this.briefs.save(runId, steeringVersion, brief);
  }
  completionExpected(rootRunId: string): boolean {
    return this.briefs.expected(rootRunId);
  }
  completionBrief(runId: string, steeringVersion: number): CompletionBrief | null {
    return this.briefs.get(runId, steeringVersion);
  }
  record(entry: FollowThroughEntry & { reason?: FollowThroughRow['reason'] }): void {
    this.write(entry, 'pending', entry.reason ?? 'continue');
  }
  sliceCause(sourceRunId: string): SliceCause | undefined {
    const cause = this.db
      .prepare('SELECT cause FROM run_follow_through_slices WHERE sourceRunId=?')
      .get(sourceRunId)?.cause;
    return cause === 'deadline' || cause === 'budget' || cause === 'restart' ? cause : undefined;
  }
  recordSlice(sourceRunId: string, cause: string): boolean {
    if (cause !== 'deadline' && cause !== 'budget' && cause !== 'restart') return false;
    const original = this.original(sourceRunId);
    const observed = this.snapshot(sourceRunId);
    if (!original || !observed) {
      this.onBlocked?.(sourceRunId);
      return false;
    }
    try {
      this.assertCurrent(observed);
    } catch {
      this.onBlocked?.(sourceRunId);
      this.close(sourceRunId, 'cancelled');
      return false;
    }
    if (
      this.db
        .prepare(`SELECT 1 FROM run_outcomes WHERE runId=? AND
      (outcome<>'continue' OR wakeAt IS NOT NULL OR workItemId IS NOT NULL)
      UNION ALL SELECT 1 FROM conversation_requests WHERE runId IN (SELECT id FROM runs WHERE rootRunId=?) AND status IN ('draft','pending')
      UNION ALL SELECT 1 FROM native_continuations WHERE rootRunId=? AND status IN ('pending','submitting','held')
      UNION ALL SELECT 1 FROM action_continuations WHERE rootRunId=? AND status IN ('pending','submitting','held')
      UNION ALL SELECT 1 FROM delegated_runs d WHERE rootRunId=? AND mode IN ('background','work_held') AND status<>'cancelled'
        AND NOT EXISTS (SELECT 1 FROM delivery_receipts WHERE source='delegate' AND sourceId=d.requestId)
      UNION ALL SELECT 1 FROM helper_runs h JOIN runs r ON r.id=h.parentRunId WHERE h.rootRunId=? AND r.chatId=?
        AND (h.status='running' OR (h.mode='background' AND h.status<>'stopped'
          AND NOT EXISTS (SELECT 1 FROM delivery_receipts WHERE source='helper' AND sourceId='helper-result-'||h.id)))
        AND NOT EXISTS (SELECT 1 FROM runs WHERE id=? AND requestId='helper-result-'||h.id)
      LIMIT 1`)
        .get(
          sourceRunId,
          original.rootRunId,
          original.rootRunId,
          original.rootRunId,
          original.rootRunId,
          original.rootRunId,
          original.chatId,
          sourceRunId,
        )
    )
      return false;
    const latest = this.db
      .prepare(
        'SELECT id FROM runs WHERE rootRunId=? AND chatId=? ORDER BY created DESC,rowid DESC LIMIT 1',
      )
      .get(original.rootRunId, original.chatId);
    if (latest?.id !== sourceRunId) return false;
    const recordedCause = this.sliceCause(sourceRunId);
    cause = recordedCause ?? cause;
    const run = this.db
      .prepare(
        'SELECT status,deadline,(SELECT COUNT(*) FROM run_slice_tools WHERE runId=runs.id) AS toolCalls FROM runs WHERE id=?',
      )
      .get(sourceRunId);
    if (!run || !['completed', 'interrupted', 'expired'].includes(String(run.status))) return false;
    if (
      cause === 'restart' &&
      !['interrupted', 'expired'].includes(String(run.status)) &&
      !this.db
        .prepare(
          'SELECT 1 FROM operation_request_dispatches WHERE runId=? AND uncertainAt IS NOT NULL',
        )
        .get(sourceRunId)
    )
      return false;
    if (cause === 'deadline' && Number(run.deadline) > Date.now()) return false;
    if (cause === 'budget' && Number(run.toolCalls) < 50) return false;
    if (recordedCause) return ['pending', 'work_held'].includes(observed.status);
    if (
      !['observing', 'settled', 'work_held'].includes(observed.status) ||
      observed.reason !== 'missing_outcome'
    )
      return false;
    this.db.exec('SAVEPOINT follow_through_slice');
    try {
      this.db
        .prepare(
          "UPDATE run_follow_through SET status='observing' WHERE sourceRunId=? AND status='settled'",
        )
        .run(sourceRunId);
      this.db.prepare('INSERT INTO run_follow_through_slices VALUES (?,?)').run(sourceRunId, cause);
      this.record({ ...original, sourceRunId, reason: 'continue' });
      this.db.exec('RELEASE follow_through_slice');
      return true;
    } catch (error) {
      this.db.exec('ROLLBACK TO follow_through_slice');
      this.db.exec('RELEASE follow_through_slice');
      throw error;
    }
  }
  observe(entry: FollowThroughEntry): void {
    this.write(entry, 'observing', 'missing_outcome');
  }
  private write(
    { sourceRunId, chatId, rootRunId, account, scope, stopEpoch }: FollowThroughEntry,
    status: 'pending' | 'observing',
    reason: FollowThroughRow['reason'],
  ): void {
    this.db.exec('SAVEPOINT follow_through_write');
    try {
      const written = this.db
        .prepare(
          "INSERT INTO run_follow_through VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(sourceRunId) DO UPDATE SET status=CASE WHEN run_follow_through.status='work_held' THEN 'work_held' ELSE excluded.status END WHERE run_follow_through.status IN ('observing','work_held') AND excluded.status='pending' RETURNING sourceRunId",
        )
        .get(sourceRunId, chatId, rootRunId, account, scope, stopEpoch, status, Date.now());
      if (written)
        this.db
          .prepare(
            'INSERT INTO run_follow_through_meta VALUES (?,?) ON CONFLICT(sourceRunId) DO UPDATE SET reason=excluded.reason',
          )
          .run(sourceRunId, reason);
      if (
        written &&
        this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='descendant_work_holds'").get()
      )
        this.db
          .prepare(
            "UPDATE descendant_work_holds SET priorStatus=? WHERE kind='follow' AND id=? AND released IS NULL",
          )
          .run(status, sourceRunId);
      this.afterWrite?.(sourceRunId);
      this.db.exec('RELEASE follow_through_write');
    } catch (error) {
      this.db.exec('ROLLBACK TO follow_through_write');
      this.db.exec('RELEASE follow_through_write');
      throw error;
    }
  }
  snapshot(sourceRunId: string): FollowThroughRow | undefined {
    return this.db.prepare(`${ROW} WHERE f.sourceRunId=?`).get(sourceRunId) as
      | FollowThroughRow
      | undefined;
  }
  settleObserved(sourceRunId: string): void {
    this.db
      .prepare(
        "UPDATE run_follow_through SET status='settled' WHERE sourceRunId=? AND status='observing'",
      )
      .run(sourceRunId);
  }
  settleTerminalObservations(ownsRun?: (runId: string) => boolean): void {
    for (const row of this.db
      .prepare(`SELECT f.sourceRunId FROM run_follow_through f JOIN runs r ON r.id=f.sourceRunId
      WHERE f.status IN ('observing','settled','work_held') AND r.status IN ('interrupted','expired')`)
      .all()) {
      if (ownsRun?.(String(row.sourceRunId))) continue;
      try {
        this.recordSlice(String(row.sourceRunId), 'restart');
      } catch {
        this.onBlocked?.(String(row.sourceRunId));
      }
    }
    this.db
      .prepare(`UPDATE run_follow_through SET status='settled' WHERE status='observing'
      AND sourceRunId IN (SELECT id FROM runs WHERE status<>'running')`)
      .run();
  }
  pending(): FollowThroughRow[] {
    return this.db
      .prepare(`${ROW} WHERE f.status='pending' ORDER BY f.created,f.rowid`)
      .all() as FollowThroughRow[];
  }
  repairedBefore(rootRunId: string, sourceRunId: string): boolean {
    return !!this.db
      .prepare(
        "SELECT 1 FROM run_follow_through f JOIN run_follow_through_meta m ON m.sourceRunId=f.sourceRunId WHERE f.rootRunId=? AND m.reason='missing_outcome' AND f.status NOT IN ('observing','settled','superseded') AND f.sourceRunId<>?",
      )
      .get(rootRunId, sourceRunId);
  }
  close(sourceRunId: string, status: string): void {
    if (status === 'started' && this.sliceCause(sourceRunId)) {
      const row = this.snapshot(sourceRunId)!;
      const latest = this.db
        .prepare(
          'SELECT id,requestId FROM runs WHERE rootRunId=? AND chatId=? ORDER BY created DESC,rowid DESC LIMIT 1',
        )
        .get(row.rootRunId, row.chatId);
      if (
        latest?.id !== sourceRunId &&
        latest?.requestId !== `slice-${row.rootRunId}-after-${sourceRunId}`
      )
        status = 'superseded';
    }
    const changed = this.db
      .prepare("UPDATE run_follow_through SET status=? WHERE sourceRunId=? AND status='pending'")
      .run(status, sourceRunId);
    if (changed.changes && status === 'cancelled' && this.sliceCause(sourceRunId))
      this.onBlocked?.(sourceRunId);
  }
}
