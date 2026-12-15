import { z } from 'zod';
import { MailQuery } from '../../connectors/index.ts';
import { TOOL_SINKS, STANDING_TOOL_NAMES, standingOf } from '../../policy/index.ts';
import type { ToolSink } from '../../policy/index.ts';
import type { Minutes } from '../units.ts';

export type ArrivalSource = { tool: string; args: Record<string, unknown> };
export type ArrivalWatchSpec = {
  type: 'arrival_watch';
  source: ArrivalSource;
  label: string;
  everyMinutes: Minutes;
  workItemId?: string;
  standing?: string[];
  time?: undefined;
  timezone?: undefined;
};

export const ARRIVAL_INTERVAL = Object.freeze({ min: 5, localMin: 1, max: 1440, default: 5 });
export const STANDING_MAX = 4;

const MailArgs = z.strictObject({
  accountId: z.string().regex(/^mail_[A-Za-z0-9_-]{43}$/),
  query: MailQuery.optional(),
});
const CalendarArgs = z.strictObject({
  account: z.string().trim().min(1).max(254).optional(),
  query: z.string().trim().min(1).max(200).optional(),
});
const TodoArgs = z.strictObject({
  list: z.string().trim().min(1).max(200).optional(),
  status: z.enum(['open', 'completed', 'all']).optional(),
});
const ARGUMENTS: Readonly<Record<string, z.ZodType<Record<string, unknown>>>> = Object.freeze({
  mail_search: MailArgs,
  calendar_read: CalendarArgs,
  ms_todo: TodoArgs,
});
const PLAIN_ARGUMENTS = z.record(
  z.string(),
  z.union([z.string().max(500), z.number(), z.boolean()]),
);
const own = (object: object, key: string): unknown =>
  Object.hasOwn(object, key) ? (object as Record<string, unknown>)[key] : undefined;
const failure = (message: string): never => {
  throw new Error(message);
};

export function arrivalMinimum(
  tool: string,
  registry: Readonly<Record<string, ToolSink>> = TOOL_SINKS,
): number {
  return Object.hasOwn(registry, tool) && registry[tool]!.sink === 'local_read'
    ? ARRIVAL_INTERVAL.localMin
    : ARRIVAL_INTERVAL.min;
}

export function normalizeSource(
  input: unknown,
  registry: Readonly<Record<string, ToolSink>> = TOOL_SINKS,
): ArrivalSource {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    return failure('A watch needs a source with a tool and its arguments.');
  const tool = own(input, 'tool');
  if (typeof tool !== 'string' || !Object.hasOwn(registry, tool) || !registry[tool]!.watchable)
    return failure(
      `${typeof tool === 'string' ? tool.slice(0, 60) : 'That'} cannot be watched. Watch mail or a calendar.`,
    );
  const declared = registry[tool]!.watchable!;
  const rawArgs = own(input, 'args') ?? {};
  if (
    !rawArgs ||
    typeof rawArgs !== 'object' ||
    Array.isArray(rawArgs) ||
    Object.keys(rawArgs).some((key) => !declared.args.includes(key))
  )
    return failure(`A ${tool} watch can fix only: ${declared.args.join(', ')}.`);
  const parsed = (ARGUMENTS[tool] ?? PLAIN_ARGUMENTS).safeParse(rawArgs);
  if (!parsed.success)
    return failure(
      parsed.error.issues
        .map((issue) => issue.message)
        .join(' ')
        .slice(0, 300),
    );
  return { tool, args: parsed.data };
}

export function normalizeStanding(input: unknown, source: ArrivalSource): string[] {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > STANDING_MAX)
    return failure(`Name at most ${STANDING_MAX} standing actions.`);
  const names = input.map((name) => (typeof name === 'string' ? name : ''));
  const allowed = STANDING_TOOL_NAMES.filter((name) =>
    standingOf(name)!.after.includes(source.tool),
  );
  for (const name of names)
    if (!allowed.includes(name))
      return failure(
        `${name.slice(0, 60) || 'That'} cannot be a standing action for this watch. Choose from: ${allowed.join(', ') || 'none'}.`,
      );
  if (new Set(names).size !== names.length) return failure('Name each standing action once.');
  return [...names].sort();
}

export function normalizeArrivalSpec(input: object): ArrivalWatchSpec {
  const source = normalizeSource(own(input, 'source'));
  const label = own(input, 'label');
  const everyMinutes = own(input, 'everyMinutes') as number;
  const workItemId = own(input, 'workItemId');
  const standing = normalizeStanding(own(input, 'standing'), source);
  if (typeof label !== 'string' || !label.trim() || label.length > 254)
    return failure('Name the account this watch reads.');
  if (
    !Number.isInteger(everyMinutes) ||
    everyMinutes < arrivalMinimum(source.tool) ||
    everyMinutes > ARRIVAL_INTERVAL.max
  )
    return failure(
      `A watch checks every ${arrivalMinimum(source.tool)} to ${ARRIVAL_INTERVAL.max} minutes.`,
    );
  if (
    workItemId !== undefined &&
    (typeof workItemId !== 'string' || !workItemId || workItemId.length > 100)
  )
    return failure('Choose the work item id.');
  return {
    type: 'arrival_watch',
    source,
    label: label.trim(),
    everyMinutes,
    ...(workItemId ? { workItemId } : {}),
    ...(standing.length ? { standing } : {}),
  };
}

export function describeSource(source: ArrivalSource, label: string): string {
  const args = source.args as { query?: Record<string, string> | string };
  if (source.tool === 'mail_search') {
    const query = (args.query ?? {}) as Record<string, string>;
    const parts = [
      query.from && `from ${query.from}`,
      query.subject && `about "${query.subject}"`,
      query.text && `matching "${query.text}"`,
    ].filter(Boolean);
    return `new mail in ${label}${parts.length ? ` ${parts.join(' ')}` : ''}`;
  }
  if (source.tool === 'ms_todo') {
    const todo = source.args as { list?: string; status?: string };
    const kind = todo.status === 'completed' ? 'completed tasks' : 'tasks';
    return `new ${kind} in ${todo.list ? `the ${todo.list} list in Microsoft To Do` : label}`;
  }
  return `calendar changes in ${label}${typeof args.query === 'string' ? ` matching "${args.query}"` : ''}`;
}
