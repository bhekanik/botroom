import { LocalTools } from '../../tools/index.ts';
import type { Observation } from './watch-sources.ts';
import type { ArrivalRun, ArrivalTarget } from './arrival-readers.ts';

type TodoJob = {
  id: string;
  status: string;
  reason?: string;
  result: object | null;
};
export type TodoExecution = {
  submit(
    input: {
      kind: 'command';
      command: string;
      args: string[];
      workspaceId: string;
      requiresAuth: boolean;
    },
    options: Record<string, unknown>,
  ): { id: string };
  wait(id: string, ms: number): Promise<TodoJob | null | undefined>;
  cancel(id: string): unknown;
  workers(): {
    account: string;
    revoked?: unknown;
    online?: unknown;
    inventory: { capabilities?: string[] };
  }[];
};

const TERMINAL = ['completed', 'failed', 'cancelled', 'needs_review'];
const JOB_WAIT_MS = 15_000;
const TODO_LIMIT = 50;

export const todoReady = (execution: Pick<TodoExecution, 'workers'>, account: string): boolean =>
  execution
    .workers()
    .some(
      (worker) =>
        worker.account === account &&
        !worker.revoked &&
        worker.online &&
        worker.inventory.capabilities?.includes('tool:ms-todo'),
    );

export async function todoObservation(
  execution: TodoExecution,
  target: ArrivalTarget,
  run: ArrivalRun,
  at: number,
): Promise<Observation> {
  let step = 0;
  const adapter = new LocalTools({
    source: 'ms-todo on a paired computer',
    run: async (_binary, argv) => {
      run.signal?.throwIfAborted();
      const job = execution.submit(
        {
          kind: 'command',
          command: 'ms-todo',
          args: argv,
          workspaceId: 'personal',
          requiresAuth: true,
        },
        {
          botId: target.botId,
          chatId: target.chatId,
          requestId: `arrival-todo-${target.watchId}-${at}-${step++}`,
          authorizingBotIds: [target.botId],
          deadline: at + JOB_WAIT_MS + 5000,
          account: target.account,
        },
      );
      const done = await execution.wait(job.id, JOB_WAIT_MS);
      if (!done || !TERMINAL.includes(done.status)) {
        execution.cancel(job.id);
        throw Object.assign(
          new Error(
            done?.status === 'waiting_approval'
              ? 'A permission rule asks before this To Do read.'
              : 'No computer answered the To Do read in time.',
          ),
          { code: 'BOTROOM_WORKER' },
        );
      }
      const result = done.result as { exitCode?: number; output?: string } | null;
      if (done.status !== 'completed' || result?.exitCode || !result?.output)
        throw Object.assign(
          new Error(`To Do job ${job.id}: ${done.status}. ${done.reason ?? ''}`.trim()),
          { code: 'BOTROOM_WORKER' },
        );
      return { stdout: result.output };
    },
  });
  const found = await adapter.readTodos({
    action: 'tasks',
    limit: TODO_LIMIT,
    ...(typeof target.args.list === 'string' ? { list: target.args.list } : {}),
    ...(typeof target.args.status === 'string' ? { status: target.args.status } : {}),
  });
  const ids = (found.items as { id?: unknown }[])
    .map((item) => item.id)
    .filter((id): id is string => typeof id === 'string' && id !== '');
  return { ids, newestAt: null };
}
