import { z } from '@/lib/zod-config';
import { bool, list, maybe, num, type PolicyCard } from '@/data';

export type Origin = 'named' | 'proposed' | 'outside' | 'token';
const Line = z.looseObject({
  sink: z.enum(['net.read', 'net.send']),
  hosts: z.array(z.string()).optional().catch(undefined),
  recipients: z.array(z.string()).optional().catch(undefined),
  address: z.string().optional().catch(undefined),
  origin: z.enum(['named', 'proposed', 'outside', 'token']).catch('proposed'),
  token: z.string().optional().catch(undefined),
});
const Goal = z.looseObject({
  workItemId: z.string(),
  title: z.string().catch(''),
  doneWhen: z.string().catch(''),
  endsInDays: z.number().catch(7),
  spendLimitMicros: z.number().catch(5_000_000),
  endsAt: maybe(num),
  state: z.enum(['working', 'limit', 'ended']).optional().catch(undefined),
  spentMicros: maybe(num),
  endReason: maybe(z.string()),
});
const TaskPayload = z.looseObject({
  kind: z.literal('task'),
  intent: z.string().catch(''),
  marked: bool.catch(false),
  lines: list(Line),
  granted: bool.catch(false),
  capabilityIds: z.array(z.string()).catch([]),
  live: maybe(bool),
  taskEnded: bool.catch(false),
  grantedExpiresAt: maybe(num),
  goal: Goal.optional().catch(undefined),
});

export type TaskLine = {
  sink: 'net.read' | 'net.send';
  recipients: string[];
  hosts: string[];
  address: string | null;
  origin: Origin;
  token: string | null;
};
export type GoalPlan = {
  workItemId: string;
  title: string;
  doneWhen: string;
  endsInDays: number;
  spendLimitMicros: number;
  endsAt: number | null;
  state: 'working' | 'limit' | 'ended';
  spentMicros: number;
  endReason: string | null;
};
export type TaskPlan = {
  intent: string;
  marked: boolean;
  lines: TaskLine[];
  capabilityIds: string[];
  live: boolean;
  taskEnded: boolean;
  goal: GoalPlan | null;
};
export const GOAL_END_DAYS = [7, 10, 14, 30] as const;
export const GOAL_SPEND_MICROS = [2_000_000, 5_000_000, 10_000_000, 20_000_000] as const;
export const dollars = (micros: number) =>
  `$${(micros / 1_000_000).toFixed(micros % 1_000_000 ? 2 : 0)}`;

export function taskPlan(card: PolicyCard): TaskPlan | null {
  const parsed = TaskPayload.safeParse(card.payload);
  if (!parsed.success || (!parsed.data.lines.length && !parsed.data.goal)) return null;
  const { intent, marked, lines, capabilityIds, live, taskEnded, goal } = parsed.data;
  return {
    intent,
    marked,
    capabilityIds,
    live: live ?? capabilityIds.length > 0,
    taskEnded,
    goal: goal
      ? {
          workItemId: goal.workItemId,
          title: goal.title,
          doneWhen: goal.doneWhen,
          endsInDays: goal.endsInDays,
          spendLimitMicros: goal.spendLimitMicros,
          endsAt: goal.endsAt ?? null,
          state: goal.state ?? 'working',
          spentMicros: goal.spentMicros ?? 0,
          endReason: goal.endReason ?? null,
        }
      : null,
    lines: lines.map((line) => ({
      sink: line.sink,
      recipients: line.recipients ?? [],
      hosts: line.hosts ?? [],
      address: line.address ?? null,
      origin: line.origin,
      token: line.token ?? null,
    })),
  };
}

export function lineWords(line: TaskLine): string {
  if (line.sink === 'net.read') return `Read ${line.hosts.join(', ')}`;
  return line.recipients.length
    ? `Send email to ${line.recipients.join(', ')}`
    : `Send to ${line.hosts.join(', ')}`;
}

export const originWords = (line: Pick<TaskLine, 'origin' | 'token'>, bot: string): string =>
  line.origin === 'named'
    ? 'You named it'
    : line.origin === 'outside'
      ? 'Came from a page it read'
      : line.origin === 'token'
        ? `From a message sent with ${line.token ?? 'a token'}`
        : `${bot} proposes`;

export function planClause(lines: TaskLine[]): string {
  const parts = lines.map((line) => lineWords(line).replace(/^./, (c) => c.toLowerCase()));
  return parts.length < 3
    ? parts.join(' and ')
    : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}
