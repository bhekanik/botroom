export const rule = <const To extends readonly string[]>(from: string[], to: To) =>
  Object.freeze({ from: Object.freeze(from), to: Object.freeze(to) });

export const dreamAllRunTransitions = Object.freeze({
  start: rule([], ['running']),
  finish: rule(['running'], ['completed', 'interrupted']),
  stop: rule(['running'], ['stopped']),
  restart: rule(['running'], ['interrupted']),
});

export const dreamAllItemTransitions = Object.freeze({
  queue: rule([], ['queued']),
  start: rule(['queued'], ['running']),
  attach: rule(['running'], ['running']),
  finish: rule(['running'], ['changed', 'nothing_new', 'stopped', 'failed', 'skipped']),
  interrupt: rule(['running'], ['interrupted']),
  drop: rule(['queued'], ['not_run']),
});

export const marks = (list: readonly unknown[]) => list.map(() => '?').join(',');

export type RunEvent = keyof typeof dreamAllRunTransitions;

export type ItemEvent = keyof typeof dreamAllItemTransitions;

export type DreamAllRunStatus = (typeof dreamAllRunTransitions)[RunEvent]['to'][number];

export type DreamAllItemStatus = (typeof dreamAllItemTransitions)[ItemEvent]['to'][number];

export type DreamAllRunRow = {
  id: string;
  requestId: string;
  account: string;
  status: DreamAllRunStatus;
  created: number;
  finished: number | null;
};

export type DreamAllItemRow = {
  runId: string;
  position: number;
  botId: string;
  status: DreamAllItemStatus;
  jobId: string | null;
  reason: string | null;
};
