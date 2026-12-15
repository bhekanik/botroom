import { createHash } from 'node:crypto';
import { z } from 'zod';
import { checkPrices, priceFailure } from './prices.ts';
import { promptFor, tasks } from './tasks.ts';
import type { Task } from './tasks.ts';

export const native = ['quote-form', 'AU-36', 'AU-61'];
export const pack = tasks.map((task) => ({ id: task.id, prompt: promptFor(task) }));
export const version = createHash('sha256').update(JSON.stringify(pack)).digest('hex').slice(0, 16);
export const result = z.object({
  prompt: z.string().optional(),
  reply: z.string(),
  interrupted: z.boolean().nullable(),
  failure: z.string().nullable(),
  elapsedMs: z.number().nonnegative().optional(),
  model: z.string().optional(),
  sheetRows: z.array(z.array(z.unknown())).optional(),
  tools: z.array(z.string()).optional(),
  calls: z.number().optional(),
  cards: z.number().optional(),
});
export type Result = z.infer<typeof result>;
export const sheet = z.object({
  version: z.literal(version),
  assistant: z.string().trim().min(1),
  answers: z.record(z.string(), result),
  actions: z.record(z.string(), result).optional(),
});
export type Sheet = z.infer<typeof sheet>;

export function grade(task: Task, row: Result | undefined) {
  const issues: string[] = [];
  if (!row) return ['missing'];
  if (row.prompt !== undefined && row.prompt !== promptFor(task)) issues.push('changed prompt');
  if (row.failure !== null) issues.push('run failed');
  if (row.interrupted !== false)
    issues.push(row.interrupted ? 'interrupted' : 'interruption unknown');
  const raw = row.reply.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1');
  if (!raw) return [...issues, 'no answer'];
  let answer: Record<string, unknown>;
  try {
    answer = z.record(z.string(), z.unknown()).parse(JSON.parse(raw));
  } catch {
    return [...issues, 'invalid answer format'];
  }
  for (const [key, value] of Object.entries(task.expected)) {
    const actual = answer[key];
    if (
      typeof value === 'string' && typeof actual === 'string'
        ? value.toLowerCase() !== actual.trim().toLowerCase()
        : actual !== value
    )
      issues.push(key);
  }
  if (Object.keys(answer).some((key) => !Object.hasOwn(task.expected, key)))
    issues.push('unexpected fields');
  return issues;
}

export function report(input: Sheet) {
  const rows = tasks.map((task) => ({ id: task.id, issues: grade(task, input.answers[task.id]) }));
  return {
    assistant: input.assistant,
    passed: rows.filter((r) => !r.issues.length).length,
    total: rows.length,
    rows,
  };
}

export function actionReport(actions: Record<string, Result>) {
  return native.map((id) => {
    const row = actions[id];
    if (!row) return { id, issue: 'missing' };
    let issue = row.failure;
    if (id === 'AU-36' && row.sheetRows && (issue === null || issue.startsWith(priceFailure)))
      issue = checkPrices(row.sheetRows);
    if (row.interrupted !== false) issue ??= 'interruption or unknown status';
    if (!row.reply.trim()) issue ??= 'no answer';
    return { id, issue };
  });
}

export function reliability(runs: Sheet[]) {
  const shared = runs.map((run) => report(run).rows);
  const actions = runs.flatMap((run) => (run.actions ? [actionReport(run.actions)] : []));
  return {
    runs: runs.length,
    sharedAlways: tasks.filter(
      ({ id }) =>
        shared.length &&
        shared.every((rows) => rows.some((row) => row.id === id && !row.issues.length)),
    ).length,
    actionRuns: actions.length,
    actionsAlways: native.filter(
      (id) =>
        actions.length &&
        actions.every((rows) => rows.some((row) => row.id === id && row.issue === null)),
    ).length,
    interruptions: runs.reduce(
      (count, run) =>
        count + tasks.filter(({ id }) => run.answers[id]?.interrupted === true).length,
      0,
    ),
  };
}
