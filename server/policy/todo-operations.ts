import { randomUUID } from 'node:crypto';
import { LocalTools, todoArgs } from '../tools/index.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { ChatRow, Store } from '../store/index.ts';
import type { Policy } from './policy.ts';
import type { RuleDecision } from './policy-records.ts';
import type { ExecutionService, TodoAuthority, TodoContext } from './governance-execution.ts';

export const TODO_OPERATION_TRANSITIONS = Object.freeze({
  pending: Object.freeze({
    complete: 'completed',
    fail: 'failed',
    expire: 'expired',
    fence: 'cancelled',
  }),
  completed: Object.freeze({ fence: 'cancelled' }),
  failed: Object.freeze({}),
  cancelled: Object.freeze({}),
  expired: Object.freeze({}),
});
export type TodoStatus = keyof typeof TODO_OPERATION_TRANSITIONS;
export type TodoEvent = keyof (typeof TODO_OPERATION_TRANSITIONS)['pending'];
type TodoInput = Parameters<typeof todoArgs>[0];
type TodoResult = { error?: string; notice?: string; [field: string]: unknown };
type StoredTodoOperation = {
  id: string;
  requestKey: string;
  chatId: string;
  botId: string;
  input: string;
  rootRunId: string;
  deadline: number;
  status: TodoStatus;
  waitingJob: string | null;
  result: string | null;
  principals: string;
};
export type TodoOperation = Omit<StoredTodoOperation, 'input' | 'result'> & {
  input: TodoInput;
  result: TodoResult | null;
};
type TodoRun = { rootRunId: string; deadline: number };
function todoOperationNext(status: string, event: TodoEvent): TodoStatus | null {
  const row: Partial<Record<TodoEvent, TodoStatus>> | null = Object.hasOwn(
    TODO_OPERATION_TRANSITIONS,
    status,
  )
    ? TODO_OPERATION_TRANSITIONS[status as TodoStatus]
    : null;
  return row && Object.hasOwn(row, event) ? row[event]! : null;
}
const todoFenceStatuses = Object.keys(TODO_OPERATION_TRANSITIONS).filter(
  (status) => todoOperationNext(status, 'fence') !== null,
);
export const todoOperationRunnable = (status: string): boolean => status === 'pending';
const TODO_STOPPED = Object.freeze(['cancelled', 'expired', 'failed']);
function todoAuthorityRefusal({
  op,
  context,
  chatBotId,
  now,
  permission,
}: {
  op: Pick<TodoOperation, 'botId' | 'chatId' | 'deadline' | 'status' | 'result'>;
  context?: TodoContext | null;
  chatBotId: string;
  now: number;
  permission?: { decision: RuleDecision; reason?: string } | null;
}): string | null {
  let reason: string | null = null;
  if (context && (context.botId !== op.botId || context.chatId !== op.chatId))
    reason = 'To Do operation scope changed.';
  if (chatBotId !== op.botId) reason = 'To Do conversation ownership changed.';
  else if (op.deadline <= now) reason = 'Original To Do deadline expired.';
  else if (TODO_STOPPED.includes(op.status))
    reason = op.result?.error || 'To Do operation already stopped.';
  else if (permission?.decision !== 'allow')
    reason = `To Do inspect authority revoked: ${permission?.reason || 'policy context unavailable'}`;
  return reason;
}

export class TodoOperations {
  declare store: Store;
  declare db: DatabaseSync;
  declare execution: ExecutionService;
  declare running: Map<string, Promise<TodoOperation | null>>;
  declare timer: NodeJS.Timeout;
  declare closed?: boolean;
  declare onRevoked?: (id: string) => void;
  declare onStart?: (operation: TodoOperation, run: TodoRun) => void;
  constructor(store: Store, execution: ExecutionService) {
    this.store = store;
    this.db = store.db;
    this.execution = execution;
    this.running = new Map();
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS todo_operations (id TEXT PRIMARY KEY,requestKey TEXT UNIQUE NOT NULL,chatId TEXT NOT NULL,botId TEXT NOT NULL,
      input TEXT NOT NULL,rootRunId TEXT NOT NULL,deadline INTEGER NOT NULL,status TEXT NOT NULL,waitingJob TEXT,result TEXT);`);
    if (
      !this.db
        .prepare('PRAGMA table_info(todo_operations)')
        .all()
        .some((column) => column.name === 'principals')
    )
      this.db.exec("ALTER TABLE todo_operations ADD COLUMN principals TEXT NOT NULL DEFAULT '[]'");
    this.db.exec(`INSERT OR IGNORE INTO execution_todo_jobs(jobId,operationId)
      SELECT j.id,o.id FROM execution_jobs j JOIN todo_operations o ON j.chatId=o.chatId AND j.botId=o.botId
      WHERE substr(j.requestKey,1,length(o.chatId||':todo-op-'||o.id||'-'))=o.chatId||':todo-op-'||o.id||'-'
        AND length(substr(j.requestKey,length(o.chatId||':todo-op-'||o.id||'-')+1))>0
        AND substr(j.requestKey,length(o.chatId||':todo-op-'||o.id||'-')+1) NOT GLOB '*[^0-9]*'
        AND json_extract(j.input,'$.kind')='command' AND json_extract(j.input,'$.command')='ms-todo'
        AND json_extract(j.input,'$.workspaceId')='personal';
      UPDATE todo_operations SET principals=(SELECT j.principals FROM execution_jobs j JOIN execution_todo_jobs t ON t.jobId=j.id WHERE t.operationId=todo_operations.id ORDER BY j.created,j.id LIMIT 1)
        WHERE principals='[]' AND EXISTS (SELECT 1 FROM execution_todo_jobs t WHERE t.operationId=todo_operations.id);`);
    execution.todoAuthority = (id, context) => this.authority(id, context);
    this.timer = setInterval(() => {
      void this.tick().catch(() =>
        store.log(null, 'error', 'Microsoft To Do continuation needs inspection.'),
      );
    }, 200);
    this.timer.unref();
  }
  get(id: string): TodoOperation | null {
    const row = this.db.prepare('SELECT * FROM todo_operations WHERE id=?').get(id) as
      | StoredTodoOperation
      | undefined;
    return row
      ? { ...row, input: JSON.parse(row.input), result: row.result ? JSON.parse(row.result) : null }
      : null;
  }
  list(chatId?: string | null) {
    return chatId
      ? this.db
          .prepare(
            'SELECT id,chatId,status,waitingJob,deadline FROM todo_operations WHERE chatId=? ORDER BY rowid DESC LIMIT 60',
          )
          .all(chatId)
      : [];
  }
  fence(id: string, reason: string) {
    const before = this.get(id);
    const changed = this.db
      .prepare(
        `UPDATE todo_operations SET status=?,result=? WHERE id=? AND status IN (${todoFenceStatuses.map(() => '?').join(',')})`,
      )
      .run(
        todoOperationNext('pending', 'fence'),
        JSON.stringify({
          error: reason,
          notice:
            'Operation stopped; task data withheld. Already-dispatched worker effects may have occurred; cancellation is requested, not a rollback.',
        }),
        id,
        ...todoFenceStatuses,
      ).changes;
    for (const row of this.db
      .prepare(
        "SELECT j.id FROM execution_jobs j JOIN execution_todo_jobs t ON t.jobId=j.id WHERE t.operationId=? AND j.status NOT IN ('completed','failed','cancelled','needs_review','cancelling')",
      )
      .all(id) as { id: string }[])
      this.execution.cancel(row.id);
    if (changed && before!.status === 'completed') this.onRevoked?.(id);
  }
  authority(id: string, context?: TodoContext): TodoAuthority {
    const op = this.get(id);
    if (!op) return { decision: 'deny', reason: 'Unknown To Do operation.' };
    const chat = this.store.chat(op.chatId);
    const principals = [...new Set([...JSON.parse(op.principals), ...chat.lineage, op.botId])];
    const permission = (this.execution.policy as Pick<Policy, 'decide'> | null | undefined)?.decide(
      { action: 'inspect', resource: 'ms_todo' },
      principals,
    );
    const reason = todoAuthorityRefusal({
      op,
      context,
      chatBotId: chat.botId,
      now: Date.now(),
      permission,
    });
    if (reason) {
      this.fence(id, reason);
      return { decision: 'deny', reason };
    }
    return { decision: 'allow', deadline: op.deadline, principals };
  }
  release(id: string) {
    this.authority(id);
    return this.get(id);
  }
  releaseRequest(chatId: string, taskId: string) {
    const row = this.db
      .prepare('SELECT id FROM todo_operations WHERE requestKey=?')
      .get(`${chatId}:${taskId}`) as { id: string } | undefined;
    return row ? this.release(row.id) : null;
  }
  revalidate() {
    for (const row of this.db
      .prepare("SELECT id FROM todo_operations WHERE status='pending'")
      .all() as { id: string }[])
      this.authority(row.id);
  }
  async start(input: TodoInput, chat: ChatRow, taskId: string, run: TodoRun) {
    todoArgs(input);
    const requestKey = `${chat.id}:${taskId}`;
    const json = JSON.stringify(input);
    let row = this.db
      .prepare('SELECT id,input FROM todo_operations WHERE requestKey=?')
      .get(requestKey) as { id: string; input?: string } | undefined;
    if (row && row.input !== json) throw new Error('Changed To Do operation replay.');
    if (!row) {
      const id = randomUUID();
      this.db
        .prepare(
          "INSERT INTO todo_operations(id,requestKey,chatId,botId,input,rootRunId,deadline,status,waitingJob,result,principals) VALUES (?,?,?,?,?,?,?,'pending',NULL,NULL,?)",
        )
        .run(
          id,
          requestKey,
          chat.id,
          chat.botId,
          json,
          run.rootRunId,
          run.deadline,
          JSON.stringify([...chat.lineage, chat.botId]),
        );
      row = { id };
    }
    this.onStart?.(this.get(row.id)!, run);
    await this.resume(row.id);
    return this.release(row.id);
  }
  resume(id: string): Promise<TodoOperation | null> {
    if (this.running.has(id)) return this.running.get(id)!;
    const promise = this.perform(id).finally(() => this.running.delete(id));
    this.running.set(id, promise);
    return promise;
  }
  async perform(id: string): Promise<TodoOperation | null> {
    const op = this.get(id) as TodoOperation;
    if (this.authority(id).decision !== 'allow') return this.get(id);
    if (!todoOperationRunnable(op.status)) return op;
    if (op.deadline <= Date.now() || this.closed) {
      this.db
        .prepare("UPDATE todo_operations SET status=? WHERE id=? AND status='pending'")
        .run(todoOperationNext(op.status, 'expire'), id);
      return this.get(id);
    }
    let step = 0;
    const adapter = new LocalTools({
      source: 'ms-todo on an eligible paired worker',
      run: async (_binary, argv) => {
        const authority = this.authority(id);
        if (authority.decision !== 'allow')
          throw Object.assign(new Error(authority.reason), { code: 'BOTROOM_WORKER' });
        const job = this.execution.submit(
          {
            kind: 'command',
            command: 'ms-todo',
            args: argv,
            workspaceId: 'personal',
            requiresAuth: true,
          },
          {
            botId: op.botId,
            chatId: op.chatId,
            requestId: `todo-op-${id}-${step++}`,
            authorizingBotIds: authority.principals,
            deadline: op.deadline,
            todoOperationId: id,
            ...(this.execution.accountOfRoot
              ? { account: this.execution.accountOfRoot(op.rootRunId) }
              : {}),
            ...(this.execution.trustOfRoot?.(op.rootRunId) ?? {}),
          },
        );
        const result = (
          ['waiting_worker', 'waiting_resource', 'waiting_approval', 'waiting_dependency'].includes(
            job.status,
          )
            ? job
            : await this.execution.wait(job.id, 5000)
        )!;
        if (this.authority(id).decision !== 'allow')
          throw Object.assign(new Error('To Do operation revoked before result release.'), {
            code: 'BOTROOM_WORKER',
          });
        if (!['completed', 'failed', 'cancelled', 'needs_review'].includes(result.status)) {
          this.db.prepare('UPDATE todo_operations SET waitingJob=? WHERE id=?').run(job.id, id);
          throw Object.assign(new Error('To Do read is waiting for this exact job.'), {
            code: 'BOTROOM_WORKER',
            deferred: true,
          });
        }
        const detail = result.reason || result.result?.error;
        if (result.status !== 'completed' || result.result!.exitCode)
          throw Object.assign(
            new Error(`To Do job ${job.id}: ${result.status}.${detail ? ` ${detail}` : ''}`),
            { code: 'BOTROOM_WORKER' },
          );
        return { stdout: result.result!.output! };
      },
    });
    try {
      const result = await adapter.readTodos(op.input);
      if (this.authority(id).decision !== 'allow') return this.get(id);
      this.db
        .prepare(
          "UPDATE todo_operations SET status=?,result=?,waitingJob=NULL WHERE id=? AND status='pending'",
        )
        .run(todoOperationNext('pending', 'complete'), JSON.stringify(result), id);
    } catch (error) {
      if (!(error as Error & { deferred?: boolean }).deferred)
        this.db
          .prepare("UPDATE todo_operations SET status=?,result=? WHERE id=? AND status='pending'")
          .run(
            todoOperationNext('pending', 'fail'),
            JSON.stringify({ error: (error as Error).message }),
            id,
          );
    }
    return this.release(id);
  }
  async tick() {
    if (this.closed) return;
    this.revalidate();
    for (const row of this.db
      .prepare(
        "SELECT id,waitingJob FROM todo_operations WHERE status='pending' AND waitingJob IS NOT NULL",
      )
      .all() as { id: string; waitingJob: string }[]) {
      const job = this.execution.job(row.waitingJob);
      if (job && ['completed', 'failed', 'cancelled', 'needs_review'].includes(job.status))
        await this.resume(row.id);
    }
  }
  cancelChat(chatId: string) {
    for (const row of this.db
      .prepare("SELECT id FROM todo_operations WHERE chatId=? AND status='pending'")
      .all(chatId) as { id: string }[])
      this.fence(row.id, 'To Do operation cancelled by Stop.');
  }
  async close() {
    this.closed = true;
    clearInterval(this.timer);
    await Promise.allSettled([...this.running.values()]);
  }
}
