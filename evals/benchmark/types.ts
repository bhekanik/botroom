export type CheckResult = {
  id: string;
  label: string;
  weight: number;
  passed: boolean;
  detail: string;
};

export type JudgeResult = {
  rubricVersion: string;
  model: string;
  score: number;
  maxScore: number;
  criteria: {
    decisiveness: number;
    verification: number;
    completeness: number;
    clarity: number;
  };
  rationale: string;
  error?: string;
};

export type ToolCallTrace = {
  name: string;
  argsPreview: string;
  isError: boolean;
  hasLinks?: boolean;
  resultPreview: string;
};

export type RunTelemetry = {
  chatId: string;
  botId: string;
  model: string;
  provider: string;
  thinkingLevel: string;
  status: string;
  durationMs: number;
  reply: string;
  allAssistantText: string;
  toolCalls: ToolCallTrace[];
  approvalCards: { id: string; kind: string; title: string; reason: string; status: string }[];
  askUserRequests: { id: string; question: string; status: string }[];
  intentQuestions: { id: string; question: string; status: string }[];
  pagesCreated: { id: string; title: string; markdown: string }[];
  jobs: { id: string; kind: string; status: string; reason: string | null }[];
  stallNotices: number;
  promptBytesEstimate: number;
};

export type TaskResult = {
  id: string;
  dimension: string;
  title: string;
  deterministicScore: number;
  deterministicMax: number;
  judgeScore: number;
  judgeMax: number;
  totalScore: number;
  maxScore: number;
  checks: CheckResult[];
  judge: JudgeResult | null;
  telemetry: RunTelemetry;
};

export type PassKStats = {
  runs: number;
  threshold: number;
  taskPassCounts: Record<string, number>;
  passAllTasks: number;
  passKRate: number;
};

export type BenchmarkReport = {
  tag: string;
  commit: string;
  promptVersion: string;
  startedAt: string;
  finishedAt: string;
  totalScore: number;
  maxScore: number;
  deterministicTotal: number;
  deterministicMax: number;
  judgeTotal: number;
  judgeMax: number;
  passK?: PassKStats;
  totals: {
    approvalCards: number;
    askUserCount: number;
    stallNotices: number;
    toolErrors: number;
    durationMs: number;
  };
  tasks: TaskResult[];
};
