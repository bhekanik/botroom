type WorkerView = {
  id: string;
  name: string;
  revoked?: unknown;
  online?: unknown;
  inventory: { capabilities?: string[] };
};
type JobView = {
  id: string;
  botId: string;
  workerId?: string | null;
  status: string;
  principals: string;
  reason?: string;
  input: { kind?: string; workerId?: string; workspaceId?: string; action?: string };
  result: { exitCode?: number; error?: string; output?: string } | null;
};
export type TodoContext = { botId: string; chatId: string };
export type TodoAuthority =
  | { decision: 'deny'; reason: string }
  | { decision: 'allow'; deadline: number; principals: string[] };
export type ExecutionService = {
  workers(): WorkerView[];
  activeJobs(): JobView[];
  workerAllows(worker: WorkerView, job: JobView): unknown;
  cancel(id: string): unknown;
  submit(
    input: {
      kind: 'command';
      command: string;
      args: string[];
      workspaceId: string;
      requiresAuth: boolean;
    },
    options: Record<string, unknown>,
  ): JobView;
  wait(id: string, ms: number): Promise<JobView | null | undefined>;
  job(id: unknown): JobView | null | undefined;
  policy?: object | null;
  accountOfRoot?: (rootRunId: string) => string;
  trustOfRoot?: (rootRunId: string) => Record<string, unknown> | null | undefined;
  todoAuthority?: (id: string, context: TodoContext) => TodoAuthority | null | undefined;
};
