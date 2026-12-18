import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { markOutcomeText, markWorkCloseText, markWorkItemText } from './standing-text.ts';
import type { WorkItemDecision, WorkItemEffect, WorkItemEvent } from './work-items.machine.ts';
import type { Clock, TaskKey, Timestamp } from './units.ts';
import { decideWorkItem, restoreWorkItem, workOutcomeRefusal } from './work-items.machine.ts';
import type {
  WorkItem,
  WorkItemRow,
  RunOutcomeRow,
  WorkScope,
  WorkMeta,
  ScopeOf,
  WorkItemsOptions,
} from './work-item-records.ts';
import {
  openInput,
  openFields,
  updateInput,
  updateFields,
  closeInput,
  outcomeInput,
  outcomeFields,
} from './work-item-inputs.ts';
import { refused, changed } from './work-item-refusals.ts';
import { once, recordOutcome } from './work-item-receipts.ts';
import { SUPERSEDED_NOTE, supersededByEdit } from './outcome-supersede.ts';
import { initializeWorkItems } from './work-item-schema.ts';
import * as queries from './work-item-queries.ts';
import { ItemExecutions } from './item-executions.ts';
import { clampWorkWake } from './wake-guards.ts';
import * as suspension from './work-item-suspension.ts';
import type { ControlEvent, ControlInput, ResumeGuard } from './work-item-suspension.ts';
import {
  blockValues,
  nudgeTarget,
  openInsertValues,
  reopenValues,
  resumeInProgress,
  type ResumeRun,
} from './work-item-wakes.ts';

export * from './work-item-records.ts';
type AppliedWorkItem = Extract<WorkItemDecision, { disposition: 'applied' }>;
type IgnoredWorkItem = Extract<WorkItemDecision, { disposition: 'ignored' }>;
type DueEvent = Extract<WorkItemEvent, { type: 'clearDue' | 'deferWake' | 'nudge' }>;

export class WorkItems {
  readonly executions: ItemExecutions;
  declare store: { db: DatabaseSync };
  declare db: DatabaseSync;
  declare scopeOf: ScopeOf;
  declare assertCurrent: (meta: WorkMeta) => void;
  declare now: Clock;
  declare onItemClosed: ((id: string) => void) | null;
  declare onStalled: ((item: WorkItem, chatId: string) => void) | null;
  declare outcomeScopeOf: ScopeOf;
  declare assertOutcomeCurrent: (meta: WorkMeta) => void;
  constructor(
    store: { db: DatabaseSync },
    {
      scopeOf,
      assertCurrent,
      outcomeScopeOf = scopeOf,
      assertOutcomeCurrent = assertCurrent,
      now = Date.now,
      onItemClosed = null,
      onStalled = null,
    }: WorkItemsOptions,
  ) {
    this.store = store;
    this.db = store.db;
    this.scopeOf = scopeOf;
    this.assertCurrent = assertCurrent;
    this.now = now;
    this.onItemClosed = onItemClosed;
    this.onStalled = onStalled;
    this.outcomeScopeOf = outcomeScopeOf;
    this.assertOutcomeCurrent = assertOutcomeCurrent;
    initializeWorkItems(this.db);
    this.executions = new ItemExecutions(this.db);
  }

  scope(chatId: string, account: string): WorkScope | null {
    return queries.scope((chatId, account) => this.scopeOf(chatId, account), chatId, account);
  }
  present(row: WorkItemRow | WorkItem): WorkItem;
  present(row: WorkItemRow | WorkItem | null | undefined): WorkItem | null;
  present(row: WorkItemRow | WorkItem | null | undefined): WorkItem | null {
    return queries.present(row);
  }
  row(id: string, scope: WorkScope): WorkItemRow {
    return queries.row(this, id, scope);
  }
  active(
    scope: WorkScope,
    options: { limit?: number; hereChatId?: string | null } = {},
  ): WorkItem[] {
    return queries.active(this, scope, options);
  }
  due(now: Timestamp = this.now(), limit = 10): WorkItem[] {
    return queries.due(this, now, limit);
  }

  clearDue(id: string, dueAt: Timestamp, now: Timestamp = this.now()) {
    return this.changeDue(id, { type: 'clearDue', dueAt, now });
  }

  deferWake(id: string, dueAt: Timestamp, nextAt: Timestamp, now: Timestamp = this.now()) {
    if (!Number.isSafeInteger(nextAt) || nextAt <= now)
      throw new Error('A wake backoff needs a future time.');
    return this.changeDue(id, { type: 'deferWake', dueAt, nextAt, now });
  }

  changeDue(id: string, event: Exclude<DueEvent, { type: 'nudge' }>) {
    return suspension.changeDue(this, id, event, (row) => this.lifecycle(row, event));
  }

  resume(chatId: string, account: string, run: ResumeRun) {
    return resumeInProgress(this, chatId, account, run);
  }

  nudgeTarget = (runId: string): WorkItem | null => nudgeTarget(this, runId);

  lifecycle(row: WorkItemRow | WorkItem | null, event: DueEvent): AppliedWorkItem | IgnoredWorkItem;
  lifecycle(
    row: WorkItemRow | WorkItem | null,
    event:
      | Exclude<WorkItemEvent, DueEvent | { type: 'stall' }>
      | { type: 'stall'; noProgress: true },
  ): AppliedWorkItem;
  lifecycle(
    row: WorkItemRow | WorkItem | null,
    event: WorkItemEvent,
  ): AppliedWorkItem | IgnoredWorkItem {
    const next = decideWorkItem(row, event);
    if (next.disposition === 'refused') return this.refused(next.reason, event.type);
    return next;
  }
  refused = refused;
  changed = changed;

  effects(next: { effects: WorkItemEffect[] }, item: WorkItem, chatId: string): void {
    suspension.effects(this, next, item, chatId);
  }

  forChat(chatId: string, account: string, options: { limit?: number } = {}): WorkItem[] {
    return queries.forChat(this, chatId, account, options);
  }

  catalog(chatId: string, account: string) {
    return queries.catalog(this, chatId, account);
  }

  teamCatalog(chatId: string, account: string) {
    return queries.teamCatalog(this, chatId, account);
  }

  forPanel(chatId: string, account: string) {
    return suspension.forPanel(this, chatId, account);
  }
  suspend(
    chatId: string,
    account: string,
    input: ControlInput,
    guard: ResumeGuard,
    operationId: string,
  ) {
    return suspension.suspend(this, chatId, account, input, guard, operationId);
  }
  quiescent(id: string, expectedRevision: number) {
    suspension.quiescent(this, id, expectedRevision);
  }
  stop(id: string, account: string) {
    suspension.stop(this, id, account);
  }
  control(row: WorkItemRow, event: ControlEvent): WorkItem {
    const { status, revision, nextActionAt: due } = this.lifecycle(row, event);
    this.changed(
      this.db
        .prepare(
          'UPDATE work_items SET status=?,revision=?,updated=?,nextActionAt=? WHERE id=? AND revision=? AND status=?',
        )
        .run(status, revision, this.now(), due, row.id, row.revision, row.status),
    );
    return this.present(this.row(row.id, { botId: row.botId, account: row.account }));
  }

  completion(chatId: string, account: string, id: string) {
    return queries.completion(this, chatId, account, id);
  }
  context(chatId: string, account: string) {
    return queries.context(this, chatId, account);
  }
  contextWithIds(chatId: string, account: string) {
    return queries.contextWithIds(this, chatId, account);
  }

  once<Result>(
    taskId: TaskKey | null | undefined,
    fingerprint: string | null,
    change: () => Result,
  ): Result {
    return once(this.db, taskId, fingerprint, change);
  }

  open(chatId: string, account: string, args: unknown, meta: WorkMeta = {}) {
    const input = openInput(args);
    const scope = this.scope(chatId, account);
    if (!scope) throw new Error('Open work is available only in the bot owner’s own private chat.');
    this.assertCurrent(meta);
    const item = openFields(input);
    const fingerprint = JSON.stringify([chatId, scope.botId, scope.account, item]);
    return this.once(meta.taskId, fingerprint, () => {
      if (item.dedupeKey) {
        const existing = this.db
          .prepare('SELECT * FROM work_items WHERE botId=? AND account=? AND dedupeKey=?')
          .get(scope.botId, scope.account, item.dedupeKey) as WorkItemRow | undefined;
        if (existing) {
          restoreWorkItem(existing);
          if (existing.status === 'done' || existing.status === 'cancelled') {
            const at = this.now();
            const decision = this.lifecycle(existing, {
              type: 'reopen',
              expectedRevision: existing.revision,
              status: 'open',
              nextActionAt: clampWorkWake(item.nextActionAt, at, meta.unattended),
            });
            this.changed(
              this.db
                .prepare(
                  'UPDATE work_items SET title=?,kind=?,status=?,doneWhen=?,nextAction=?,nextActionAt=?,waitingOn=?,authority=?,priority=?,evidence=?,revision=?,updated=?,closed=NULL,lastRunId=?,lastOutcome=NULL WHERE id=? AND botId=? AND account=? AND revision=? AND status=?',
                )
                .run(...reopenValues(existing, scope, item, meta, at, decision)),
            );
            markWorkItemText(this.db, existing.id, meta, at, existing, item);
            return {
              item: this.present(this.row(existing.id, scope)),
              created: false,
              reopened: true,
            };
          }
          return { item: this.present(existing), created: false };
        }
      }
      const id = randomUUID(),
        at = this.now(),
        nextActionAt = clampWorkWake(item.nextActionAt, at, meta.unattended);
      const next = this.lifecycle(null, { type: 'open', nextActionAt });
      this.db
        .prepare(`INSERT INTO work_items(id,botId,account,chatId,title,kind,status,doneWhen,nextAction,nextActionAt,waitingOn,authority,priority,evidence,dedupeKey,revision,source,created,updated,closed,lastRunId,lastOutcome)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(...openInsertValues(id, chatId, scope, item, meta, at, next));
      this.executions.rememberOrigin(id, meta.runId);
      markWorkItemText(this.db, id, meta, at, null, item);
      return { item: this.present(this.row(id, scope)), created: true };
    });
  }

  update(chatId: string, account: string, args: unknown, meta: WorkMeta = {}) {
    const input = updateInput(args);
    const scope = this.scope(chatId, account);
    if (!scope) throw new Error('Open work is available only in the bot owner’s own private chat.');
    this.assertCurrent(meta);
    const fingerprint = JSON.stringify([
      input.id,
      input.expectedRevision,
      input,
      scope.botId,
      scope.account,
    ]);
    return this.once(meta.taskId, fingerprint, () => {
      const row = this.row(input.id, scope);
      this.lifecycle(row, { type: 'checkUpdate', expectedRevision: input.expectedRevision });
      const {
        next,
        nextAction,
        nextActionAt: rawNextAt,
        waitingOn,
        at,
        changed,
      } = updateFields(row, input, () => this.now());
      const nextActionAt =
        input.nextActionAt !== undefined
          ? clampWorkWake(rawNextAt, at, meta.unattended)
          : rawNextAt;
      const decision = this.lifecycle(row, {
        type: 'update',
        expectedRevision: input.expectedRevision,
        status: next.status,
        nextActionAt,
        changed,
        hasNextAction: !!nextAction,
        hasWaitingOn: !!waitingOn,
      });
      if (!changed) return { item: this.present(row), changed: false };
      this.changed(
        this.db
          .prepare(
            `UPDATE work_items SET title=?,kind=?,status=?,doneWhen=?,nextAction=?,nextActionAt=?,waitingOn=?,authority=?,priority=?,evidence=?,revision=?,updated=?,lastRunId=?,lastOutcome=?,editedAt=? WHERE id=? AND botId=? AND account=? AND revision=? AND status=?`,
          )
          .run(
            next.title,
            next.kind,
            decision.status,
            next.doneWhen,
            next.nextAction,
            decision.nextActionAt,
            next.waitingOn,
            next.authority,
            next.priority,
            next.evidence,
            decision.revision,
            at,
            meta.runId ?? row.lastRunId,
            row.lastOutcome,
            meta.runId ? (row.editedAt ?? null) : at,
            input.id,
            scope.botId,
            scope.account,
            row.revision,
            row.status,
          ),
      );
      markWorkItemText(this.db, input.id, meta, at, row, next);
      return { item: this.present(this.row(input.id, scope)), changed: true };
    });
  }
  close(chatId: string, account: string, args: unknown, meta: WorkMeta = {}) {
    const { input, evidence, pick } = closeInput(args);
    const scope = this.scope(chatId, account);
    if (!scope) throw new Error('Open work is available only in the bot owner’s own private chat.');
    this.assertCurrent(meta);
    const fingerprint = JSON.stringify([
      input.id,
      input.expectedRevision,
      input.status,
      evidence,
      scope.botId,
      scope.account,
      ...(pick === null ? [] : [pick]),
    ]);
    return this.once(meta.taskId, fingerprint, () => {
      const row = this.row(input.id, scope);
      const next = this.lifecycle(row, {
        type: 'close',
        expectedRevision: input.expectedRevision,
        status: input.status,
        hasEvidence: !!evidence,
      });
      const at = this.now();
      this.changed(
        this.db
          .prepare(
            'UPDATE work_items SET status=?,evidence=?,closed=?,revision=?,updated=?,lastRunId=?,lastOutcome=?,editedAt=? WHERE id=? AND botId=? AND account=? AND revision=? AND status=?',
          )
          .run(
            next.status,
            evidence,
            at,
            next.revision,
            at,
            meta.runId ?? row.lastRunId,
            input.status,
            meta.runId ? (row.editedAt ?? null) : at,
            input.id,
            scope.botId,
            scope.account,
            row.revision,
            row.status,
          ),
      );
      markWorkCloseText(this.db, input.id, meta, at);
      const item = this.present(this.row(input.id, scope));
      this.effects(next, item, chatId);
      return { item };
    });
  }

  outcome(chatId: string, account: string, args: unknown, meta: WorkMeta = {}) {
    const { input, result, reason } = outcomeInput(args, meta.runId);
    const scope = input.workItemId
      ? this.scope(chatId, account)
      : this.outcomeScopeOf(chatId, account);
    if (!scope)
      throw new Error('Run outcomes need an authorized task or the bot owner’s own private chat.');
    this.assertOutcomeCurrent(meta);
    const fields = outcomeFields(input);
    const { nextAction, waitingOn, wakeAt, evidence, facts } = fields;
    const refusal = workOutcomeRefusal(result, facts);
    if (refusal) this.refused(refusal, 'outcome');
    const fingerprint = JSON.stringify([chatId, scope.botId, scope.account, input]);
    return this.once(meta.taskId, fingerprint, () => {
      const at = this.now(),
        clampedWakeAt = clampWorkWake(wakeAt, at, meta.unattended),
        row = input.workItemId ? this.row(input.workItemId, scope) : null,
        superseded = supersededByEdit(row, meta);
      const next =
        row && !superseded
          ? this.lifecycle(row, {
              type: 'outcome',
              outcome: result,
              nextActionAt: clampedWakeAt ?? row.nextActionAt,
              facts,
            })
          : null;
      recordOutcome(this.db, {
        runId: meta.runId!,
        chatId,
        ...scope,
        outcome: result,
        reason,
        ...fields,
        wakeAt: clampedWakeAt,
        workItemId: input.workItemId ?? null,
        created: at,
      });
      let item = null,
        stalled = false;
      if (row && superseded) item = this.present(row);
      else if (row) {
        const workItemId = input.workItemId as string;
        const waitOn = result === 'ask' ? (waitingOn ?? 'person') : waitingOn;
        const appliedNext = nextAction ?? (result === 'ask' ? reason : row.nextAction);
        this.changed(
          this.db
            .prepare(
              `UPDATE work_items SET status=?,nextAction=?,nextActionAt=?,waitingOn=?,evidence=?,closed=?,revision=?,updated=?,lastRunId=?,lastOutcome=? WHERE id=? AND botId=? AND account=? AND revision=? AND status=?`,
            )
            .run(
              (next as AppliedWorkItem).status,
              appliedNext,
              (next as AppliedWorkItem).nextActionAt,
              waitOn ?? row.waitingOn,
              evidence ?? row.evidence,
              (next as AppliedWorkItem).status === 'done' ? at : null,
              (next as AppliedWorkItem).revision,
              at,
              meta.runId as string,
              result,
              workItemId,
              scope.botId,
              scope.account,
              row.revision,
              row.status,
            ),
        );
        markOutcomeText(this.db, workItemId, meta, at, row, appliedNext, waitOn, evidence);
        item = this.present(this.row(workItemId, scope));
        this.effects(next as AppliedWorkItem, item, chatId);
        if (result === 'continue' && this.stalled(workItemId)) {
          const why = `no_progress: three slices ended with the same next action and no new evidence (${nextAction}).`;
          item = this.block(
            item,
            chatId,
            at,
            why,
            this.lifecycle(item, { type: 'stall', noProgress: true }),
          );
          stalled = true;
        }
      }
      return {
        outcome: result,
        reason,
        nextAction,
        waitingOn,
        wakeAt: clampedWakeAt,
        evidence,
        workItem: item,
        ...(stalled ? { stalled: true } : {}),
        ...(superseded ? { superseded: true, note: SUPERSEDED_NOTE } : {}),
      };
    });
  }

  block(item: WorkItem, chatId: string, at: Timestamp, why: string, decision: AppliedWorkItem) {
    this.changed(
      this.db
        .prepare(
          "UPDATE work_items SET status=?,waitingOn=?,nextActionAt=?,revision=?,updated=?,lastOutcome='no_progress' WHERE id=? AND botId=? AND account=? AND revision=? AND status=?",
        )
        .run(...blockValues(item, at, why, decision)),
    );
    const blocked = this.present(this.row(item.id, { botId: item.botId, account: item.account }));
    this.effects(decision, blocked, chatId);
    return blocked;
  }

  forRuns(chatId: string, runIds: string[]): WorkItem[] {
    return queries.forRuns(this, chatId, runIds);
  }
  stalled(workItemId: string): boolean {
    return queries.stalled(this, workItemId);
  }
  outcomeFor(runId: string): RunOutcomeRow | null {
    return queries.outcomeFor(this, runId);
  }
}
export { createWorkScope } from './work-scope.ts';
