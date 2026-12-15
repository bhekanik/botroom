import { AsyncLocalStorage } from 'node:async_hooks';
import type { DatabaseSync } from 'node:sqlite';

export type ItemExecution = { workItemId: string; generation: number };
type Binding = ItemExecution & { runId: string };
type ItemState = { status: string; revision: number };
export type WorkResource = ItemExecution & {
  kind: 'job' | 'computer';
  id: string;
  confirmed?: number;
};

export class ItemExecutions {
  readonly active = new Map<string, Set<Promise<unknown>>>();
  originFor?: (
    workItemId: string,
    runId: string,
  ) => {
    rootRunId: string;
    sourceRunId?: string;
    chatId: string;
    account: string;
    botId: string;
    scope: string;
    stopEpoch: number;
  };
  readonly db: DatabaseSync;
  readonly current = new AsyncLocalStorage<ItemExecution>();

  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(
      'CREATE TABLE IF NOT EXISTS work_item_result_releases(reference TEXT PRIMARY KEY,workItemId TEXT NOT NULL,generation INTEGER NOT NULL,botId TEXT NOT NULL)',
    );
    db.exec(
      'CREATE TABLE IF NOT EXISTS work_item_resource_receipts(kind TEXT NOT NULL,id TEXT NOT NULL,workItemId TEXT NOT NULL,generation INTEGER NOT NULL,botId TEXT NOT NULL,PRIMARY KEY(kind,id))',
    );
    db.exec(
      'CREATE TABLE IF NOT EXISTS work_item_execution_origins(workItemId TEXT PRIMARY KEY,record TEXT NOT NULL,botId TEXT NOT NULL)',
    );
    db.exec(
      `CREATE TABLE IF NOT EXISTS work_item_execution_resources(kind TEXT NOT NULL,id TEXT NOT NULL,workItemId TEXT NOT NULL,generation INTEGER NOT NULL,botId TEXT NOT NULL,PRIMARY KEY(kind,id));`,
    );
    db.exec(`CREATE TABLE IF NOT EXISTS work_item_execution_runs (
      runId TEXT PRIMARY KEY, workItemId TEXT NOT NULL, generation INTEGER NOT NULL, botId TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS work_item_execution_items ON work_item_execution_runs(workItemId,generation);
    CREATE TABLE IF NOT EXISTS work_item_execution_references (
      reference TEXT PRIMARY KEY, workItemId TEXT NOT NULL, generation INTEGER NOT NULL, botId TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS work_item_suspensions (
      workItemId TEXT PRIMARY KEY, generation INTEGER NOT NULL, resumeStatus TEXT NOT NULL,
      reason TEXT, scope TEXT NOT NULL, stopEpoch INTEGER NOT NULL, botId TEXT NOT NULL
    );`);
  }

  state(workItemId: string): ItemState | undefined {
    return this.db.prepare('SELECT status,revision FROM work_items WHERE id=?').get(workItemId) as
      | ItemState
      | undefined;
  }

  generation(workItemId: string): number {
    return (
      (
        this.db
          .prepare('SELECT generation FROM work_item_suspensions WHERE workItemId=?')
          .get(workItemId) as { generation: number } | undefined
      )?.generation ?? 0
    );
  }

  capture(workItemId: string, expectedRevision?: number): ItemExecution {
    const scope = { workItemId, generation: this.generation(workItemId) };
    this.assert(scope);
    if (expectedRevision !== undefined && this.state(workItemId)?.revision !== expectedRevision)
      throw new Error('The selected work item changed before admission.');
    return scope;
  }

  assert(scope: ItemExecution | null | undefined): void {
    if (!scope) return;
    const state = this.state(scope.workItemId);
    if (
      !state ||
      !Number.isSafeInteger(state.revision) ||
      state.revision < 1 ||
      !Number.isSafeInteger(scope.generation) ||
      scope.generation < 0 ||
      !['open', 'waiting', 'blocked'].includes(state.status) ||
      this.generation(scope.workItemId) !== scope.generation
    ) {
      throw Object.assign(
        new Error('This work item paused, ended or changed. No new step was admitted.'),
        { code: 'work_item_suspended' },
      );
    }
  }

  forRun(runId: string | null | undefined): ItemExecution | undefined {
    if (!runId) return undefined;
    return this.db
      .prepare('SELECT workItemId,generation FROM work_item_execution_runs WHERE runId=?')
      .get(runId) as ItemExecution | undefined;
  }

  bind(runId: string, scope: ItemExecution | null | undefined): void {
    if (!scope) return;
    this.assert(scope);
    const prior = this.forRun(runId);
    if (prior && (prior.workItemId !== scope.workItemId || prior.generation !== scope.generation))
      throw new Error('The work execution changed on retry.');
    this.db
      .prepare(
        'INSERT OR IGNORE INTO work_item_execution_runs(runId,workItemId,generation,botId) SELECT ?,id,?,botId FROM work_items WHERE id=?',
      )
      .run(runId, scope.generation, scope.workItemId);
  }

  rememberOrigin(workItemId: string, runId: string | undefined, replace = false): void {
    if (!runId || !this.originFor) return;
    const origin = this.originFor(workItemId, runId);
    this.db
      .prepare(
        `INSERT OR ${replace ? 'REPLACE' : 'IGNORE'} INTO work_item_execution_origins(workItemId,record,botId) VALUES (?,?,?)`,
      )
      .run(workItemId, JSON.stringify(origin), origin.botId);
  }

  origin(workItemId: string): ReturnType<NonNullable<ItemExecutions['originFor']>> | null {
    const row = this.db
      .prepare('SELECT record FROM work_item_execution_origins WHERE workItemId=?')
      .get(workItemId) as { record: string } | undefined;
    return row ? JSON.parse(row.record) : null;
  }

  link(reference: string, runId: string | null | undefined): void {
    const scope = this.forRun(runId) ?? this.current.getStore();
    if (!scope) return;
    this.assert(scope);
    const prior = this.reference(reference);
    if (prior && (prior.workItemId !== scope.workItemId || prior.generation !== scope.generation))
      throw new Error('The work result changed its original execution.');
    this.db
      .prepare(
        'INSERT OR IGNORE INTO work_item_execution_references(reference,workItemId,generation,botId) SELECT ?,id,?,botId FROM work_items WHERE id=?',
      )
      .run(reference, scope.generation, scope.workItemId);
  }

  reference(reference: string): ItemExecution | undefined {
    return this.db
      .prepare('SELECT workItemId,generation FROM work_item_execution_references WHERE reference=?')
      .get(reference) as ItemExecution | undefined;
  }

  referenceHeld(reference: string): boolean {
    const scope = this.resultScope(reference);
    if (!scope) return false;
    try {
      this.assert(scope);
      return false;
    } catch {
      return true;
    }
  }

  request(requestId: string, sourceRunId?: string | null): ItemExecution | undefined {
    return this.resultScope(requestId) ?? this.forRun(sourceRunId) ?? this.current.getStore();
  }

  resultScope(reference: string): ItemExecution | undefined {
    return (
      (this.db
        .prepare('SELECT workItemId,generation FROM work_item_result_releases WHERE reference=?')
        .get(reference) as ItemExecution | undefined) ?? this.reference(reference)
    );
  }

  releaseResult(reference: string, original: ItemExecution, target: ItemExecution): void {
    this.assert(target);
    const prior = this.resultScope(reference);
    if (
      !prior ||
      prior.workItemId !== original.workItemId ||
      target.workItemId !== original.workItemId ||
      prior.generation !== original.generation ||
      target.generation <= original.generation
    )
      throw new Error('The retained result changed its execution identity.');
    this.db
      .prepare(
        'INSERT OR REPLACE INTO work_item_result_releases(reference,workItemId,generation,botId) SELECT ?,id,?,botId FROM work_items WHERE id=?',
      )
      .run(reference, target.generation, target.workItemId);
  }

  held(runId: string | null | undefined): boolean {
    const scope = this.forRun(runId);
    if (!scope) return false;
    try {
      this.assert(scope);
      return false;
    } catch {
      return true;
    }
  }

  runs(workItemId: string): Binding[] {
    return this.db
      .prepare(
        'SELECT runId,workItemId,generation FROM work_item_execution_runs WHERE workItemId=?',
      )
      .all(workItemId) as Binding[];
  }

  within<Result>(scope: ItemExecution | undefined, action: () => Result): Result {
    this.assert(scope);
    const result = scope ? this.current.run(scope, action) : action();
    if (scope && result instanceof Promise) {
      const pending = this.active.get(scope.workItemId) ?? new Set<Promise<unknown>>();
      this.active.set(scope.workItemId, pending);
      pending.add(result);
      const settled = () => {
        pending.delete(result);
        if (!pending.size) this.active.delete(scope.workItemId);
      };
      void result.then(settled, settled);
    }
    return result;
  }
  inFlight(id: string): boolean {
    return !!this.active.get(id)?.size;
  }
  assertModel(runId: string): void {
    const scope = this.forRun(runId);
    const state = scope && this.state(scope.workItemId);
    if (
      scope &&
      state &&
      ['done', 'cancelled'].includes(state.status) &&
      this.generation(scope.workItemId) === scope.generation
    )
      return;
    this.assert(scope);
  }

  bindResource(kind: WorkResource['kind'], id: string): void {
    const scope = this.current.getStore();
    if (!scope) return;
    this.assert(scope);
    const prior = this.resource(kind, id);
    if (prior && (prior.workItemId !== scope.workItemId || prior.generation !== scope.generation))
      throw new Error(
        'The original effect belongs to an earlier execution. Inspect it before starting a new effect.',
      );
    this.db
      .prepare(
        'INSERT OR IGNORE INTO work_item_execution_resources(kind,id,workItemId,generation,botId) SELECT ?,?,id,?,botId FROM work_items WHERE id=?',
      )
      .run(kind, id, scope.generation, scope.workItemId);
  }

  resource(kind: WorkResource['kind'], id: string): WorkResource | undefined {
    return this.db
      .prepare(
        'SELECT kind,id,workItemId,generation FROM work_item_execution_resources WHERE kind=? AND id=?',
      )
      .get(kind, id) as WorkResource | undefined;
  }

  resources(workItemId: string): WorkResource[] {
    return this.db
      .prepare(
        'SELECT r.kind,r.id,r.workItemId,r.generation,EXISTS(SELECT 1 FROM work_item_resource_receipts a WHERE a.kind=r.kind AND a.id=r.id AND a.generation=r.generation) AS confirmed FROM work_item_execution_resources r WHERE r.workItemId=?',
      )
      .all(workItemId) as WorkResource[];
  }
  confirmResource(resource: WorkResource): void {
    this.db
      .prepare(
        'INSERT OR IGNORE INTO work_item_resource_receipts(kind,id,workItemId,generation,botId) SELECT kind,id,workItemId,generation,botId FROM work_item_execution_resources WHERE kind=? AND id=? AND generation=?',
      )
      .run(resource.kind, resource.id, resource.generation);
  }
}
