import { createHash } from 'node:crypto';
import type { Continuations } from './continuations.ts';
import type { ItemExecutions } from './item-executions.ts';
import type { NativeContinuationRow, ActionContinuationRow } from './continuation-records.ts';

type Held = {
  reference: string;
  kind: 'native' | 'action';
  id: string;
  workItemId: string;
  generation: number;
  identity: string;
  priorStatus: string;
  released: number | null;
  acceptedRunId: string | null;
};

export class ContinuationWorkHolds {
  readonly owner: Continuations;
  constructor(owner: Continuations) {
    this.owner = owner;
    owner.store.db.exec(`CREATE TABLE IF NOT EXISTS continuation_work_holds(
      reference TEXT PRIMARY KEY,kind TEXT NOT NULL,id TEXT NOT NULL,workItemId TEXT NOT NULL,
      generation INTEGER NOT NULL,identity TEXT NOT NULL,priorStatus TEXT NOT NULL,released INTEGER,botId TEXT NOT NULL)`);
    if (
      !owner.store.db
        .prepare('PRAGMA table_info(continuation_work_holds)')
        .all()
        .some((column) => column.name === 'acceptedRunId')
    )
      owner.store.db.exec('ALTER TABLE continuation_work_holds ADD COLUMN acceptedRunId TEXT');
  }

  rows(itemId: string): Held[] {
    return this.owner.store.db
      .prepare(
        'SELECT * FROM continuation_work_holds WHERE workItemId=? AND released IS NULL AND acceptedRunId IS NULL',
      )
      .all(itemId) as Held[];
  }

  record(
    kind: Held['kind'],
    id: string,
  ): NativeContinuationRow | ActionContinuationRow | undefined {
    return this.owner.store.db
      .prepare(
        kind === 'native'
          ? 'SELECT * FROM native_continuations WHERE jobId=?'
          : 'SELECT * FROM action_continuations WHERE id=?',
      )
      .get(id) as NativeContinuationRow | ActionContinuationRow | undefined;
  }

  identity(row: NativeContinuationRow | ActionContinuationRow): string {
    const { status, ...identity } = row;
    return createHash('sha256').update(JSON.stringify(identity)).digest('hex');
  }

  hold(itemId: string): void {
    const { db } = this.owner.store;
    if (
      !db.isTransaction ||
      !['pausing', 'paused'].includes(
        String(db.prepare('SELECT status FROM work_items WHERE id=?').get(itemId)?.status),
      )
    )
      throw new Error('Result holds require the atomic Work pause transaction.');
    const executions = this.owner.itemExecutions;
    if (!executions) throw new Error('Work result ownership is unavailable.');
    for (const kind of ['native', 'action'] as const) {
      const table = kind === 'native' ? 'native_continuations' : 'action_continuations';
      const reference =
        kind === 'native'
          ? "'native-result-'||c.jobId"
          : "'action-result-'||c.kind||'-'||c.referenceId";
      const rows = db
        .prepare(`SELECT c.*,${reference} AS reference FROM ${table} c JOIN work_item_execution_references r ON r.reference=${reference}
        WHERE r.workItemId=? AND c.status IN ('observing','pending','submitting')`)
        .all(itemId);
      for (const candidate of rows) {
        const key = String(candidate.reference);
        const id = String(kind === 'native' ? candidate.jobId : candidate.id);
        const row = this.record(kind, id)!;
        const scope = executions.resultScope(key)!;
        const decision =
          kind === 'native'
            ? this.owner.nativeEvent(id, { type: 'hold' })
            : this.owner.actionEvent(id, { type: 'hold' });
        if (decision.disposition !== 'applied')
          throw new Error('The result could not enter its durable hold.');
        db.prepare(`INSERT INTO continuation_work_holds(reference,kind,id,workItemId,generation,identity,priorStatus,released,botId)
          SELECT ?,?,?,?,?,?,?,NULL,botId FROM work_items WHERE id=?
          ON CONFLICT(reference) DO UPDATE SET generation=excluded.generation,identity=excluded.identity,priorStatus=excluded.priorStatus,released=NULL WHERE continuation_work_holds.released IS NOT NULL`).run(
          key,
          kind,
          id,
          itemId,
          scope.generation,
          this.identity(row),
          String(row.status),
          itemId,
        );
      }
    }
  }

  assertHeld(row: Held, executions: ItemExecutions, admitted = false): void {
    if (!['native', 'action'].includes(row.kind))
      throw new Error('The retained result owner is unknown.');
    const current = this.record(row.kind, row.id);
    const scope = executions.resultScope(row.reference);
    if (
      !current ||
      current.status !== 'held' ||
      this.identity(current) !== row.identity ||
      scope?.workItemId !== row.workItemId ||
      scope.generation !== row.generation
    )
      throw new Error('A retained result changed while held. Inspect it before resuming.');
    if (
      !admitted &&
      this.owner.store.db.prepare('SELECT 1 FROM runs WHERE requestId=?').get(row.reference)
    )
      throw new Error(
        'A retained result already entered an earlier run. Inspect that run before resuming.',
      );
    if (
      !this.owner.store.db
        .prepare(`SELECT 1 FROM work_item_execution_runs b JOIN runs r ON r.id=b.runId
      WHERE b.workItemId=? AND r.rootRunId=? AND r.chatId=?`)
        .get(row.workItemId, current.rootRunId, current.chatId)
    )
      throw new Error(
        'The retained result no longer belongs to its original conversation and request.',
      );
  }

  pending(itemId: string): boolean {
    try {
      const orphan = this.owner.store.db
        .prepare(`SELECT 1 FROM work_item_execution_references r WHERE r.workItemId=? AND
        (EXISTS (SELECT 1 FROM native_continuations n WHERE r.reference='native-result-'||n.jobId AND n.status='held') OR
         EXISTS (SELECT 1 FROM action_continuations a WHERE r.reference='action-result-'||a.kind||'-'||a.referenceId AND a.status='held'))
        AND NOT EXISTS (SELECT 1 FROM continuation_work_holds h WHERE h.reference=r.reference AND h.released IS NULL AND h.acceptedRunId IS NULL)`)
        .get(itemId);
      if (orphan) return true;
      for (const row of this.rows(itemId)) this.assertHeld(row, this.owner.itemExecutions!);
      return false;
    } catch {
      return true;
    }
  }

  release(itemId: string): void {
    if (!this.owner.store.db.isTransaction || this.pending(itemId))
      throw new Error(
        'Result release requires the atomic Work resume transaction and verified holds.',
      );
    const executions = this.owner.itemExecutions!;
    const rows = this.rows(itemId);
    for (const row of rows) this.assertHeld(row, executions);
    const target = executions.capture(itemId);
    for (const row of rows) {
      executions.releaseResult(row.reference, row, target);
      const decision =
        row.kind === 'native'
          ? this.owner.nativeEvent(row.id, { type: 'release' })
          : this.owner.actionEvent(row.id, { type: 'release' });
      if (decision.disposition !== 'applied')
        throw new Error('The retained result could not leave its hold.');
      this.owner.store.db
        .prepare(
          'UPDATE continuation_work_holds SET released=? WHERE reference=? AND released IS NULL',
        )
        .run(target.generation, row.reference);
    }
  }

  accepted(reference: string, runId: string, token: string): void {
    const db = this.owner.store.db;
    db.exec('SAVEPOINT continuation_accepted');
    try {
      const row = db
        .prepare(
          'SELECT * FROM continuation_work_holds WHERE reference=? AND released IS NULL AND acceptedRunId IS NULL',
        )
        .get(reference) as Held | undefined;
      if (row) {
        this.assertHeld(row, this.owner.itemExecutions!, true);
        const current = this.record(row.kind, row.id)!;
        if (!current.content || row.priorStatus !== 'submitting')
          throw new Error('The retained result has no original delivery intent.');
        const inputHash = createHash('sha256').update(current.content).digest('hex');
        const run = db
          .prepare(`SELECT r.id FROM runs r JOIN input_receipts i ON i.runId=r.id JOIN work_item_execution_runs b ON b.runId=r.id
          WHERE r.id=? AND r.requestId=? AND i.requestId=r.requestId AND i.chatId=r.chatId AND i.token=?
          AND b.workItemId=? AND b.generation=? AND r.status<>'running' AND r.rootRunId=? AND r.chatId=? AND i.inputHash=?`)
          .get(
            runId,
            reference,
            token,
            row.workItemId,
            row.generation,
            current.rootRunId,
            current.chatId,
            inputHash,
          );
        if (!run)
          throw new Error('The retained result has no settled, exact owned admission receipt.');
        const decision =
          row.kind === 'native'
            ? this.owner.nativeEvent(row.id, { type: 'admitted' })
            : this.owner.actionEvent(row.id, { type: 'admitted' });
        if (decision.disposition !== 'applied')
          throw new Error('The accepted result observation was refused.');
        db.prepare(
          'UPDATE continuation_work_holds SET acceptedRunId=? WHERE reference=? AND acceptedRunId IS NULL',
        ).run(runId, reference);
      }
      db.exec('RELEASE continuation_accepted');
    } catch (error) {
      db.exec('ROLLBACK TO continuation_accepted');
      db.exec('RELEASE continuation_accepted');
      throw error;
    }
  }
}
