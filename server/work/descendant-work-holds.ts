import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { ItemExecutions } from './item-executions.ts';
import { deliveryKeyOf } from './helper-run-records.ts';

type Kind = 'helper' | 'delegate' | 'follow';
type Row = Record<string, string | number | null>;
type Held = {
  reference: string;
  kind: Kind;
  id: string;
  workItemId: string;
  generation: number;
  identity: string;
  priorMode: string | null;
  priorStatus: string;
  released: number | null;
};
const owners = {
  helper: { table: 'helper_runs', key: 'id', source: 'parentRunId' },
  delegate: { table: 'delegated_runs', key: 'requestId', source: 'parentRunId' },
  follow: { table: 'run_follow_through', key: 'sourceRunId', source: 'sourceRunId' },
} as const;
const mutable = new Set([
  'mode',
  'status',
  'resultJson',
  'artifactIdsJson',
  'errorCode',
  'errorText',
  'endedAt',
  'progress',
  'continuationRunId',
  'historyText',
  'deliveryText',
  'inputTextsJson',
  'trailJson',
]);

export class DescendantWorkHolds {
  readonly db: DatabaseSync;
  readonly executions: ItemExecutions;
  constructor(db: DatabaseSync, executions: ItemExecutions) {
    this.db = db;
    this.executions = executions;
    db.exec(`CREATE TABLE IF NOT EXISTS descendant_work_holds(
      reference TEXT PRIMARY KEY,kind TEXT NOT NULL,id TEXT NOT NULL,workItemId TEXT NOT NULL,
      generation INTEGER NOT NULL,identity TEXT NOT NULL,priorMode TEXT,priorStatus TEXT NOT NULL,
      released INTEGER,botId TEXT NOT NULL)`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS helper_work_hold_settlement AFTER UPDATE OF status ON helper_runs
      WHEN NEW.mode='work_held' AND NEW.status<>'running'
      BEGIN
        UPDATE descendant_work_holds SET priorStatus=NEW.status
          WHERE kind='helper' AND id=NEW.id AND released IS NULL
          AND (priorStatus='running' OR NEW.resultJson IS NOT OLD.resultJson);
        UPDATE helper_runs SET status='running' WHERE id=NEW.id;
      END`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS delegate_work_hold_retention BEFORE DELETE ON delegated_runs
      WHEN OLD.mode='work_held' AND EXISTS (
        SELECT 1 FROM descendant_work_holds WHERE kind='delegate' AND id=OLD.requestId AND released IS NULL
      ) BEGIN SELECT RAISE(IGNORE); END`);
  }

  rows(itemId: string): Held[] {
    return this.db
      .prepare('SELECT * FROM descendant_work_holds WHERE workItemId=? AND released IS NULL')
      .all(itemId) as Held[];
  }

  retain(sourceRunId: string): void {
    const scope = this.executions.forRun(sourceRunId);
    if (!scope) return;
    const item = this.db.prepare('SELECT status FROM work_items WHERE id=?').get(scope.workItemId);
    if (!item) return;
    if (['pausing', 'paused'].includes(String(item.status))) this.hold(scope.workItemId);
    else if (this.executions.held(sourceRunId)) {
      const row = this.row('follow', sourceRunId);
      if (!row) return;
      const reference = this.reference('follow', row);
      if (!this.executions.reference(reference) || this.executions.referenceHeld(reference))
        this.holdRows(scope.workItemId, sourceRunId);
    }
  }

  private row(kind: Kind, id: string): Row | undefined {
    const owner = owners[kind];
    return this.db.prepare(`SELECT * FROM ${owner.table} WHERE ${owner.key}=?`).get(id) as
      | Row
      | undefined;
  }

  private identity(row: Row): string {
    return createHash('sha256')
      .update(
        JSON.stringify(
          Object.fromEntries(Object.entries(row).filter(([key]) => !mutable.has(key))),
        ),
      )
      .digest('hex');
  }

  private reference(kind: Kind, row: Row): string {
    if (kind === 'helper') return deliveryKeyOf(String(row.id), Number(row.round ?? 0));
    if (kind === 'delegate') return String(row.requestId);
    const teammate = this.db
      .prepare(`SELECT id FROM delegated_runs WHERE childChatId=? AND rootRunId=?
      AND mode IN ('background','work_held') ORDER BY startedAt DESC,rowid DESC LIMIT 1`)
      .get(String(row.chatId), String(row.rootRunId));
    if (teammate) return `delegate-slice-${teammate.id}-${row.sourceRunId}`;
    return `slice-${row.rootRunId}-after-${row.sourceRunId}`;
  }

  private retainReference(reference: string, sourceRunId: string): void {
    const source = this.executions.forRun(sourceRunId);
    if (!source) throw new Error('The retained descendant has no original execution binding.');
    const prior = this.executions.reference(reference);
    if (prior && (prior.workItemId !== source.workItemId || prior.generation !== source.generation))
      throw new Error('The retained descendant changed its original execution binding.');
    this.db
      .prepare(`INSERT OR IGNORE INTO work_item_execution_references(reference,workItemId,generation,botId)
      SELECT ?,workItemId,generation,botId FROM work_item_execution_runs WHERE runId=?`)
      .run(reference, sourceRunId);
  }

  hold(itemId: string): void {
    if (
      !this.db.isTransaction ||
      !['pausing', 'paused'].includes(
        String(this.db.prepare('SELECT status FROM work_items WHERE id=?').get(itemId)?.status),
      )
    )
      throw new Error('Descendant holds require the atomic Work pause transaction.');
    this.holdRows(itemId);
  }

  private holdRows(itemId: string, retainedSource?: string): void {
    if (!this.db.isTransaction)
      throw new Error('Descendant retention requires an atomic owner transaction.');
    for (const kind of ['helper', 'delegate', 'follow'] as const) {
      const owner = owners[kind];
      const candidates = this.db
        .prepare(
          kind === 'follow'
            ? `SELECT d.* FROM run_follow_through d LEFT JOIN work_item_execution_runs b ON b.runId=d.sourceRunId
            LEFT JOIN run_follow_through_meta m ON m.sourceRunId=d.sourceRunId
            LEFT JOIN work_item_execution_references e ON e.reference='slice-'||d.rootRunId||'-after-'||d.sourceRunId AND m.reason='nudge'
            WHERE COALESCE(e.workItemId,b.workItemId)=?`
            : `SELECT d.* FROM ${owner.table} d
        JOIN work_item_execution_runs b ON b.runId=d.${owner.source} WHERE b.workItemId=?`,
        )
        .all(itemId) as Row[];
      for (const row of candidates) {
        if (retainedSource && (kind !== 'follow' || row.sourceRunId !== retainedSource)) continue;
        if (kind === 'helper' && (row.mode === 'work_held' || row.status === 'stopped')) continue;
        if (kind === 'delegate' && (row.mode !== 'background' || row.status === 'cancelled'))
          continue;
        if (kind === 'follow' && !['pending', 'observing'].includes(String(row.status))) continue;
        const reference = this.reference(kind, row);
        const receipt =
          kind === 'helper'
            ? this.db
                .prepare("SELECT 1 FROM delivery_receipts WHERE source='helper' AND sourceId=?")
                .get(reference)
            : kind === 'delegate'
              ? this.db
                  .prepare("SELECT 1 FROM delivery_receipts WHERE source='delegate' AND sourceId=?")
                  .get(reference)
              : null;
        if (receipt) continue;
        const source = String(row[owner.source]);
        if (kind !== 'follow' && row.childChatId) {
          const children = this.db
            .prepare(
              `SELECT id FROM runs WHERE chatId=?${kind === 'delegate' ? ' AND rootRunId=?' : ''}`,
            )
            .all(
              ...(kind === 'delegate'
                ? [row.childChatId, String(row.rootRunId)]
                : [row.childChatId]),
            );
          for (const child of children) {
            const binding = this.executions.forRun(String(child.id));
            if (binding && binding.workItemId !== itemId)
              throw new Error(
                'A retained child belongs to another work item. Nothing was rebound.',
              );
            this.db
              .prepare(`INSERT OR IGNORE INTO work_item_execution_runs(runId,workItemId,generation,botId)
              SELECT ?,workItemId,generation,botId FROM work_item_execution_runs WHERE runId=?`)
              .run(String(child.id), source);
          }
        }
        const targetNudge =
          kind === 'follow' &&
          this.db
            .prepare("SELECT 1 FROM run_follow_through_meta WHERE sourceRunId=? AND reason='nudge'")
            .get(source);
        if (!targetNudge || !this.executions.reference(reference))
          this.retainReference(reference, source);
        if (kind === 'delegate') this.retainReference(`delegate-result-${row.id}`, source);
        const scope = this.executions.resultScope(reference)!;
        this.db
          .prepare(`INSERT INTO descendant_work_holds
          (reference,kind,id,workItemId,generation,identity,priorMode,priorStatus,released,botId)
          SELECT ?,?,?,?,?,?,?,?,NULL,botId FROM work_items WHERE id=?
          ON CONFLICT(reference) DO UPDATE SET generation=excluded.generation,identity=excluded.identity,
          priorMode=excluded.priorMode,priorStatus=excluded.priorStatus,released=NULL
          WHERE descendant_work_holds.released IS NOT NULL`)
          .run(
            reference,
            kind,
            String(row[owner.key]),
            itemId,
            scope.generation,
            this.identity(row),
            row.mode ?? null,
            String(row.status),
            itemId,
          );
        if (kind === 'follow') {
          this.db
            .prepare("UPDATE run_follow_through SET status='work_held' WHERE sourceRunId=?")
            .run(String(row.sourceRunId));
        } else {
          this.db
            .prepare(
              `UPDATE ${owner.table} SET mode='work_held'${kind === 'helper' ? ",status='running'" : ''} WHERE ${owner.key}=?`,
            )
            .run(String(row[owner.key]));
        }
      }
    }
  }

  private assertHeld(held: Held): Row {
    const row = this.row(held.kind, held.id);
    const scope = this.executions.resultScope(held.reference);
    if (
      !row ||
      this.identity(row) !== held.identity ||
      scope?.workItemId !== held.workItemId ||
      scope.generation !== held.generation ||
      (held.kind === 'follow' ? row.status !== 'work_held' : row.mode !== 'work_held')
    ) {
      throw new Error(
        'A retained descendant changed its original ownership. Inspect it before resuming.',
      );
    }
    const delivery = held.kind === 'delegate' ? `delegate-result-${row.id}` : held.reference;
    const admitted = this.db
      .prepare('SELECT status FROM runs WHERE requestId=? ORDER BY created DESC,rowid DESC LIMIT 1')
      .get(delivery);
    if (admitted && admitted.status !== 'completed') {
      throw new Error(
        'A retained descendant entered an unfinished result turn. Inspect it before resuming.',
      );
    }
    if (held.kind === 'helper' && held.priorStatus === 'running') {
      throw new Error(
        'The retained helper has not settled. Keep Pausing until its owned run stops.',
      );
    }
    return row;
  }

  pending(itemId: string): boolean {
    try {
      for (const kind of ['helper', 'delegate', 'follow'] as const) {
        const owner = owners[kind];
        const orphan = this.db
          .prepare(`SELECT 1 FROM ${owner.table} d
          JOIN work_item_execution_runs b ON b.runId=d.${owner.source}
          WHERE b.workItemId=? AND d.${kind === 'follow' ? 'status' : 'mode'}='work_held'
          AND NOT EXISTS (SELECT 1 FROM descendant_work_holds h WHERE h.kind=? AND h.id=d.${owner.key} AND h.released IS NULL) LIMIT 1`)
          .get(itemId, kind);
        if (orphan) return true;
      }
      for (const row of this.rows(itemId)) this.assertHeld(row);
      return false;
    } catch {
      return true;
    }
  }

  release(itemId: string): void {
    if (!this.db.isTransaction || this.pending(itemId)) {
      throw new Error(
        'Descendant release requires the atomic authorized Work resume transaction and verified holds.',
      );
    }
    const target = this.executions.capture(itemId);
    const retained = this.rows(itemId).map((held) => ({ held, row: this.assertHeld(held) }));
    const released = new Set<string>();
    const releaseReference = (reference: string) => {
      if (released.has(reference)) return;
      this.executions.releaseResult(reference, this.executions.resultScope(reference)!, target);
      released.add(reference);
    };
    for (const { held, row } of retained) {
      releaseReference(held.reference);
      if (held.kind === 'delegate') {
        const resultReference = `delegate-result-${row.id}`;
        releaseReference(resultReference);
        const interrupted =
          row.childChatId && !row.resultJson
            ? this.db
                .prepare(
                  'SELECT id,status FROM runs WHERE chatId=? AND rootRunId=? ORDER BY created DESC,rowid DESC LIMIT 1',
                )
                .get(row.childChatId, String(row.rootRunId))
            : undefined;
        const continuation =
          row.continuationRunId ??
          (interrupted && ['interrupted', 'expired'].includes(String(interrupted.status))
            ? interrupted.id
            : null);
        if (continuation) {
          this.db
            .prepare('UPDATE delegated_runs SET continuationRunId=? WHERE requestId=?')
            .run(continuation, held.id);
          const slice = `delegate-slice-${row.id}-${continuation}`;
          this.retainReference(slice, String(continuation));
          releaseReference(slice);
        }
      }
      const owner = owners[held.kind];
      if (held.kind === 'follow') {
        this.db
          .prepare('UPDATE run_follow_through SET status=? WHERE sourceRunId=?')
          .run(held.priorStatus, held.id);
      } else {
        this.db
          .prepare(`UPDATE ${owner.table} SET mode=?,status=? WHERE ${owner.key}=?`)
          .run(
            held.priorMode,
            held.kind === 'helper' ? held.priorStatus : String(row.status),
            held.id,
          );
      }
      this.db
        .prepare(
          'UPDATE descendant_work_holds SET released=? WHERE reference=? AND released IS NULL',
        )
        .run(target.generation, held.reference);
    }
  }
}
