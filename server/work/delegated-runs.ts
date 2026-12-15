import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Clock } from './units.ts';
import { readAuthority } from '../policy/index.ts';
import { SLICE_MS } from '../store/index.ts';
import { writeDeliveryReceipt } from './delivery-receipts.ts';
import type { DeliveryEnding } from './delivery-reasons.ts';
import { MAX_PARALLEL_TEAMMATES } from './bounded-helpers.ts';
import {
  CHILD_RUNS_OF_ROOT,
  MAX_CHILD_RUNS_PER_ROOT,
  DelegationBackstopError,
} from './delegated-run-records.ts';
import { initializeHelperRuns } from './helper-run-schema.ts';
import type {
  DelegatedAuthority,
  DelegatedRunStatus,
  DelegatedResult,
  DelegatedTask,
  TaskRequestScope,
  TaskGuards,
} from './delegated-run-records.ts';
import { initializeDelegatedRuns } from './delegated-run-schema.ts';
import * as queries from './delegated-run-queries.ts';
import type { ItemExecutions } from './item-executions.ts';

export {
  MAX_CHILD_RUNS_PER_ROOT,
  DELEGATION_SAFETY_STOP,
  DelegationBackstopError,
} from './delegated-run-records.ts';
export type {
  DelegatedAuthority,
  DelegatedRunStatus,
  DelegatedResult,
  DelegatedTask,
} from './delegated-run-records.ts';

export class DelegatedRuns {
  itemExecutions?: ItemExecutions;
  declare db: DatabaseSync;
  declare now: Clock;
  taskGuards: TaskGuards | null = null;
  constructor(db: DatabaseSync, { now = Date.now }: { now?: Clock } = {}) {
    this.db = db;
    this.now = now;
    initializeDelegatedRuns(db);
    initializeHelperRuns(db);
    this.removeOrphans();
  }
  removeOrphans() {
    return queries.removeOrphans(this.db);
  }
  reserve({
    rootRunId,
    parentChatId,
    targetBotId,
    requestId,
    authority = null,
    parentRunId = null,
    capacity = false,
  }: {
    rootRunId: string;
    parentChatId: string;
    targetBotId: string;
    requestId: string;
    authority?: DelegatedAuthority | null;
    parentRunId?: string | null;
    capacity?: boolean;
  }): void {
    this.itemExecutions?.assert(this.itemExecutions.forRun(parentRunId));
    if (typeof rootRunId !== 'string' || !rootRunId) throw new DelegationBackstopError();
    if (
      capacity &&
      !this.db
        .prepare('SELECT 1 FROM delegated_runs WHERE requestId=? AND rootRunId=?')
        .get(requestId, rootRunId) &&
      this.activeAtLevel(rootRunId, parentChatId) >= MAX_PARALLEL_TEAMMATES
    )
      throw new Error(
        'Four teammates are already working at this level. Background work can queue; wait for a result before another inline question.',
      );
    const taken = this.db
      .prepare(`INSERT INTO delegated_runs (id, rootRunId, parentChatId, targetBotId, requestId, parentRunId, authorityJson, labelsJson, status, startedAt)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, 'running', ? WHERE ${CHILD_RUNS_OF_ROOT} < ?
      ON CONFLICT(requestId) DO NOTHING`)
      .run(
        randomUUID(),
        rootRunId,
        parentChatId,
        targetBotId,
        requestId,
        parentRunId,
        authority ? JSON.stringify(authority) : null,
        authority ? JSON.stringify(authority.labels) : null,
        this.now(),
        rootRunId,
        rootRunId,
        MAX_CHILD_RUNS_PER_ROOT,
      );
    if (
      !taken.changes &&
      !this.db
        .prepare('SELECT 1 FROM delegated_runs WHERE requestId=? AND rootRunId=?')
        .get(requestId, rootRunId)
    )
      throw new DelegationBackstopError();
  }
  authorityFor(childChatId: string, rootRunId: string): string | null {
    return (
      (
        this.db
          .prepare(
            'SELECT authorityJson FROM delegated_runs WHERE childChatId=? AND rootRunId=? ORDER BY startedAt DESC, rowid DESC LIMIT 1',
          )
          .get(childChatId, rootRunId) as { authorityJson: string | null } | undefined
      )?.authorityJson ?? null
    );
  }
  attach(requestId: string, childChatId: string): void {
    this.db
      .prepare('UPDATE delegated_runs SET childChatId=? WHERE requestId=?')
      .run(childChatId, requestId);
  }
  release(requestId: string): void {
    this.db
      .prepare("DELETE FROM delegated_runs WHERE requestId=? AND status='running'")
      .run(requestId);
  }
  finish(requestId: string, status: DelegatedRunStatus): void {
    this.db
      .prepare(
        "UPDATE delegated_runs SET status=?, endedAt=? WHERE requestId=? AND status='running'",
      )
      .run(status, this.now(), requestId);
  }
  count(rootRunId: string): number {
    return queries.count(this.db, rootRunId);
  }
  task(requestId: string): DelegatedTask | undefined {
    return this.db
      .prepare("SELECT * FROM delegated_runs WHERE requestId=? AND mode='background'")
      .get(requestId) as DelegatedTask | undefined;
  }
  backgroundExchanges(chatId: string, account: string, since: number) {
    return queries.backgroundExchanges(this.db, chatId, account, since);
  }
  deliveryTask(requestId: string): DelegatedTask | undefined {
    return this.db
      .prepare("SELECT * FROM delegated_runs WHERE mode='background' AND 'delegate-result-'||id=?")
      .get(requestId) as DelegatedTask | undefined;
  }
  childTask(childChatId: string, rootRunId: string): DelegatedTask | undefined {
    return this.db
      .prepare(`SELECT d.* FROM delegated_runs d WHERE childChatId=? AND rootRunId=? AND mode='background'
      AND NOT EXISTS (SELECT 1 FROM delegated_runs newer WHERE newer.childChatId=d.childChatId AND newer.rootRunId=d.rootRunId
        AND (newer.startedAt>d.startedAt OR newer.startedAt=d.startedAt AND newer.rowid>d.rowid))
      ORDER BY startedAt DESC,d.rowid DESC LIMIT 1`)
      .get(childChatId, rootRunId) as DelegatedTask | undefined;
  }
  ancestorTask(chatId: string, rootRunId: string): DelegatedTask | undefined {
    return this.db
      .prepare(`WITH RECURSIVE ancestors(id,parentId) AS (
      SELECT id,parentId FROM chats WHERE id=? UNION ALL SELECT c.id,c.parentId FROM chats c JOIN ancestors a ON c.id=a.parentId)
      SELECT d.* FROM delegated_runs d JOIN ancestors a ON a.id=d.childChatId WHERE d.rootRunId=? AND d.mode='background'
      AND NOT EXISTS (SELECT 1 FROM delegated_runs newer WHERE newer.childChatId=d.childChatId AND newer.rootRunId=d.rootRunId
        AND (newer.startedAt>d.startedAt OR newer.startedAt=d.startedAt AND newer.rowid>d.rowid))
      ORDER BY d.startedAt DESC,d.rowid DESC LIMIT 1`)
      .get(chatId, rootRunId) as DelegatedTask | undefined;
  }
  missingTask(chatId: string, rootRunId: string): boolean {
    return !!this.db
      .prepare(`WITH RECURSIVE ancestors(id,parentId) AS (
      SELECT id,parentId FROM chats WHERE id=? UNION ALL SELECT c.id,c.parentId FROM chats c JOIN ancestors a ON c.id=a.parentId)
      SELECT 1 FROM runs r JOIN ancestors a ON a.id=r.chatId WHERE r.rootRunId=? AND r.requestId LIKE 'delegate-task-%'
      AND NOT EXISTS (SELECT 1 FROM delegated_runs d WHERE d.mode='background' AND d.childChatId=r.chatId AND d.rootRunId=r.rootRunId) LIMIT 1`)
      .get(chatId, rootRunId);
  }
  openTask(input: {
    rootRunId: string;
    parentRunId: string;
    parentChatId: string;
    targetBotId: string;
    requestId: string;
    authority: DelegatedAuthority;
    requester: string;
    scope: string;
    stopEpoch: number;
    goal: string;
  }): DelegatedTask {
    this.reserve(input);
    const prior = this.task(input.requestId);
    if (prior) {
      if (
        prior.rootRunId !== input.rootRunId ||
        prior.parentChatId !== input.parentChatId ||
        prior.targetBotId !== input.targetBotId ||
        prior.goal !== input.goal
      )
        throw new Error('A replayed teammate task changed its request.');
      return this.assertTask(prior);
    }
    this.db
      .prepare(
        "UPDATE delegated_runs SET mode='background',status='pending',parentRunId=?,requester=?,scope=?,stopEpoch=?,goal=? WHERE requestId=? AND mode='inline'",
      )
      .run(
        input.parentRunId,
        input.requester,
        input.scope,
        input.stopEpoch,
        input.goal,
        input.requestId,
      );
    const row = this.task(input.requestId);
    if (!row) throw new Error('The teammate task was not recorded.');
    this.assertTask(row);
    return row;
  }
  assertActiveTask(input: Pick<DelegatedTask, 'requestId'>): DelegatedTask {
    const row = this.assertTask(input);
    if (!['pending', 'running'].includes(row.status))
      throw new Error('The teammate task has ended. Nothing was done.');
    return row;
  }
  outstanding(): DelegatedTask[] {
    return queries.outstanding(this.db);
  }
  open(rootRunId: string): boolean {
    return (
      this.outstanding().some((row) => row.rootRunId === rootRunId) ||
      !!this.db
        .prepare(`SELECT 1 FROM runs r WHERE r.rootRunId=? AND r.requestId LIKE 'delegate-task-%'
      AND NOT EXISTS (SELECT 1 FROM delegated_runs d WHERE d.mode='background' AND d.childChatId=r.chatId AND d.rootRunId=r.rootRunId) LIMIT 1`)
        .get(rootRunId)
    );
  }
  pendingTeammates(only?: string): (chatId: string) => boolean {
    const rows = queries.pendingTeammateScopes(this.db, only);
    const byChat = new Map<string, TaskRequestScope[]>();
    for (const row of rows) {
      const list = byChat.get(row.parentChatId);
      if (list) list.push(row);
      else byChat.set(row.parentChatId, [row]);
    }
    return (chatId) =>
      byChat.get(chatId)?.some((row) => this.taskGuards?.parentCurrent(row)) ?? false;
  }
  busyTask(parentChatId: string, targetBotId: string, exceptRequestId: string) {
    return queries.busyTaskOf(this.db, parentChatId, targetBotId, exceptRequestId);
  }
  steerable(childChatId: string, account: string): boolean {
    const row = queries.runningTaskOf(this.db, childChatId, account);
    if (!row) return false;
    try {
      this.assertTask(row);
      return true;
    } catch {
      return false;
    }
  }
  assertTask(input: Pick<DelegatedTask, 'requestId'>): DelegatedTask {
    const row = this.task(input.requestId);
    const root =
      row &&
      this.db
        .prepare(`SELECT r.chatId,r.status,o.source,o.words,q.account FROM runs r
      JOIN run_origins o ON o.runId=r.id JOIN run_requesters q ON q.rootRunId=r.id WHERE r.id=? AND r.rootRunId=r.id`)
        .get(row.rootRunId);
    const source =
      row && this.db.prepare('SELECT chatId,rootRunId FROM runs WHERE id=?').get(row.parentRunId);
    const authority = readAuthority(row?.authorityJson);
    if (
      !row ||
      !['pending', 'running', 'completed', 'failed'].includes(row.status) ||
      !root ||
      ['cancelled', 'stopped'].includes(String(root.status)) ||
      root.source !== 'owner' ||
      root.words !== 'person' ||
      root.chatId !== row.parentChatId ||
      root.account !== row.requester ||
      source?.chatId !== row.parentChatId ||
      source.rootRunId !== row.rootRunId ||
      !authority ||
      authority.fromRunId !== row.parentRunId ||
      authority.rootRunId !== row.rootRunId ||
      authority.requester !== row.requester ||
      authority.audience !== row.requester ||
      authority.kind !== 'teammate' ||
      !this.taskGuards?.current(row)
    )
      throw new Error(
        'The original teammate task stopped or lost its authority. Nothing was done.',
      );
    return row;
  }
  assertParent(chatId: string, rootRunId: string): void {
    const chat = this.db.prepare('SELECT parentId FROM chats WHERE id=?').get(chatId);
    if (!chat || chat.parentId !== null) return;
    const row = this.db
      .prepare(
        "SELECT * FROM delegated_runs WHERE mode='background' AND parentChatId=? AND rootRunId=? ORDER BY startedAt,rowid LIMIT 1",
      )
      .get(chatId, rootRunId) as DelegatedTask | undefined;
    if (!row) {
      if (
        this.db
          .prepare(
            "SELECT 1 FROM runs WHERE rootRunId=? AND requestId LIKE 'delegate-task-%' LIMIT 1",
          )
          .get(rootRunId)
      )
        throw new Error('The original teammate request is missing. Nothing was done.');
      return;
    }
    const root = this.db
      .prepare(`SELECT r.chatId,r.status,o.source,o.words,q.account FROM runs r JOIN run_origins o ON o.runId=r.id
      JOIN run_requesters q ON q.rootRunId=r.id WHERE r.id=? AND r.rootRunId=r.id`)
      .get(rootRunId);
    if (
      !root ||
      root.chatId !== chatId ||
      root.account !== row.requester ||
      root.source !== 'owner' ||
      root.words !== 'person' ||
      ['cancelled', 'stopped'].includes(String(root.status)) ||
      !this.taskGuards?.parentCurrent(row)
    )
      throw new Error('The original teammate request stopped or changed. Nothing was done.');
  }
  sliceAuthority(
    childChatId: string,
    rootRunId: string,
    deadline: number,
  ): ReturnType<typeof readAuthority> {
    const row = this.childTask(childChatId, rootRunId);
    if (!row) return null;
    this.assertTask(row);
    if (!['pending', 'running'].includes(row.status))
      throw new Error('This teammate task has ended.');
    const authority = readAuthority(row.authorityJson);
    if (!authority) throw new Error('The teammate task has no readable authority.');
    return { ...authority, expiresAt: deadline };
  }
  activeAtLevel(rootRunId: string, parentChatId: string): number {
    return queries.activeAtLevel(this.db, () => this.now(), rootRunId, parentChatId);
  }
  started(requestId: string): boolean {
    const row = this.task(requestId);
    if (!row || row.status === 'cancelled') return false;
    if (row.status === 'running') return true;
    if (this.activeAtLevel(row.rootRunId, row.parentChatId) >= MAX_PARALLEL_TEAMMATES) return false;
    return !!this.db
      .prepare(
        "UPDATE delegated_runs SET status='running' WHERE requestId=? AND mode='background' AND status='pending'",
      )
      .run(requestId).changes;
  }
  history(requestId: string, text: string): void {
    this.db
      .prepare(
        "UPDATE delegated_runs SET historyText=? WHERE requestId=? AND mode='background' AND status='pending' AND historyText IS NULL",
      )
      .run(text, requestId);
  }
  continueAfter(childChatId: string, rootRunId: string, runId: string): void {
    this.db
      .prepare(
        "UPDATE delegated_runs SET continuationRunId=? WHERE childChatId=? AND rootRunId=? AND mode='background' AND status='running'",
      )
      .run(runId, childChatId, rootRunId);
  }
  continued(requestId: string, runId: string): void {
    this.db
      .prepare(
        'UPDATE delegated_runs SET continuationRunId=NULL WHERE requestId=? AND continuationRunId=?',
      )
      .run(requestId, runId);
  }
  admission(
    chatId: string,
    requestId: string,
    rootRunId: string | undefined,
  ): (DelegatedTask & { deadline: number }) | null {
    if (rootRunId) this.assertParent(chatId, rootRunId);
    let row = this.db
      .prepare(`SELECT * FROM delegated_runs WHERE mode='background' AND rootRunId=? AND
      ((childChatId=? AND (requestId=? OR ?='delegate-slice-'||id||'-'||continuationRunId))
      OR (parentChatId=? AND ?='delegate-result-'||id))`)
      .get(rootRunId ?? '', chatId, requestId, requestId, chatId, requestId) as
      | DelegatedTask
      | undefined;
    if (!row && rootRunId && !requestId.startsWith('delegate-')) {
      const active = this.childTask(chatId, rootRunId);
      if (active) row = this.assertActiveTask(active);
    }
    if (!row) {
      if (rootRunId && this.missingTask(chatId, rootRunId))
        throw new Error('The original teammate task is missing. Nothing was done.');
      if (/^delegate-(?:task|slice|result)-/.test(requestId))
        throw new Error('No original teammate task admits this input.');
      return null;
    }
    this.assertTask(row);
    if (
      (chatId === row.childChatId && !['pending', 'running'].includes(row.status)) ||
      (chatId === row.parentChatId && !row.resultJson)
    )
      throw new Error('The teammate task cannot admit this input.');
    const deadline = Math.min(this.now() + SLICE_MS, this.taskGuards?.deadline(row) ?? Infinity);
    if (!Number.isSafeInteger(deadline) || deadline <= this.now())
      throw new Error('The teammate task capability window has ended.');
    return { ...row, deadline };
  }
  settleTask(requestId: string, result: { status: string; reply: string }): void {
    const status = result.status === 'completed' ? 'completed' : 'failed';
    this.db
      .prepare(
        "UPDATE delegated_runs SET status=?,resultJson=?,endedAt=? WHERE requestId=? AND mode IN ('background','work_held') AND status IN ('pending','running')",
      )
      .run(status, JSON.stringify({ status, reply: result.reply }), this.now(), requestId);
  }
  resultFor(requestId: string): DelegatedResult {
    const row = this.assertTask({ requestId });
    const value: unknown = JSON.parse(row.resultJson ?? 'null');
    if (
      !value ||
      typeof value !== 'object' ||
      !('status' in value) ||
      !('reply' in value) ||
      !['completed', 'failed'].includes(String(value.status)) ||
      typeof value.reply !== 'string' ||
      !value.reply.trim() ||
      value.status !== row.status
    )
      throw new Error('The teammate result is missing or unreadable.');
    return { status: value.status === 'completed' ? 'completed' : 'failed', reply: value.reply };
  }
  prepareDelivery(requestId: string, text: string): string {
    const row = this.assertTask({ requestId });
    if (!row.resultJson || !['completed', 'failed'].includes(row.status))
      throw new Error('The teammate result is not ready for delivery.');
    this.db
      .prepare(
        'UPDATE delegated_runs SET deliveryText=? WHERE requestId=? AND deliveryText IS NULL',
      )
      .run(text, requestId);
    const prepared = this.task(requestId)?.deliveryText;
    if (!prepared) throw new Error('The teammate delivery intent is missing.');
    return prepared;
  }
  prepareInput(
    chatId: string,
    requestId: string,
    rootRunId: string | undefined,
    content: string,
  ): string {
    const row = this.admission(chatId, requestId, rootRunId);
    if (!row || row.parentChatId === chatId) return content;
    const path = `$.${JSON.stringify(requestId)}`;
    this.db
      .prepare(`UPDATE delegated_runs SET inputTextsJson=json_set(COALESCE(inputTextsJson,'{}'),?,?)
      WHERE requestId=? AND json_type(COALESCE(inputTextsJson,'{}'),?) IS NULL`)
      .run(path, content, row.requestId, path);
    const saved = this.db
      .prepare(
        'SELECT json_extract(inputTextsJson,?) AS content FROM delegated_runs WHERE requestId=?',
      )
      .get(path, row.requestId);
    if (typeof saved?.content !== 'string')
      throw new Error('The teammate admission intent is missing.');
    return saved.content;
  }
  receipt(requestId: string, ending: DeliveryEnding): void {
    const row = this.task(requestId);
    if (row)
      writeDeliveryReceipt(this.db, {
        ...ending,
        source: 'delegate',
        sourceId: requestId,
        chatId: row.parentChatId,
        now: this.now(),
      });
  }
  cancelTask(requestId: string): void {
    this.db
      .prepare(
        "UPDATE delegated_runs SET status='cancelled',endedAt=COALESCE(endedAt,?) WHERE requestId=? AND mode='background' AND status<>'cancelled'",
      )
      .run(this.now(), requestId);
    this.receipt(requestId, { failure: 'stopped' });
  }
  cancelChat(chatId: string): string[] {
    const rows = this.outstanding().filter(
      (task) => task.parentChatId === chatId || task.childChatId === chatId,
    );
    for (const row of rows) this.cancelTask(row.requestId);
    return rows.flatMap((row) => (row.childChatId ? [row.childChatId] : []));
  }
}
