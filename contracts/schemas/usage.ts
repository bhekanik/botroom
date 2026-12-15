import { z } from './schema.ts';
import { UnknownSpendHold } from './spend-holds.ts';
import type { Usage as Report } from '../generated/api-types.generated.ts';

const Amount = z.number().finite();
const view = z.looseObject;
const Totals = view({
  moneyMicros: Amount,
  tokens: Amount,
  computerSeconds: Amount,
  events: Amount,
});
const Limit = view({ capMicros: Amount.nullable(), spentMicros: Amount, state: z.string() });
const Aggregate = { amountMicros: Amount, tokens: Amount, seconds: Amount, events: Amount };

const Money = view({
  openrouter: Amount,
  speech: Amount,
  web_search: Amount,
  cloud_computer: Amount,
  manual: Amount,
});
const Tokens = view({
  subscription_model: Amount,
  openrouter: Amount,
  native_agent: Amount,
  local_model: Amount,
  custom_model: Amount,
});
const Seconds = view({ cloud_computer: Amount, worker_computer: Amount });

export const Usage = view({
  month: z.string(),
  currentMonth: z.string(),
  timezone: z.string(),
  from: Amount,
  to: Amount,
  today: z.string().nullable(),
  previousMonth: z.string(),
  comparedTo: z.enum(['same_time_last_month', 'last_month']),
  owner: z.boolean(),
  totals: Totals,
  previous: Totals,
  workspace: Totals.nullable(),
  householdUse: z.array(
    view({
      account: z.string(),
      name: z.string().nullable(),
      source: z.string(),
      calls: Amount,
      amountMicros: Amount,
    }),
  ),
  budgets: z.array(Limit.extend({ source: z.string() })),
  overall: Limit.extend({ unknownHolds: z.array(UnknownSpendHold).optional() }),
  fixed: z.array(
    view({
      id: z.string().min(1),
      name: z.string(),
      monthlyMicros: Amount,
      startsAt: Amount,
      endsAt: Amount.nullable(),
    }),
  ),
  plans: z.array(
    view({
      id: z.string(),
      label: z.string(),
      tokens: Amount,
      previousTokens: Amount,
      unreported: Amount,
    }),
  ),
  daily: z.array(view({ day: z.string(), money: Money, tokens: Tokens, seconds: Seconds })),
  bots: z.array(view({ botId: z.string(), ...Aggregate, model: z.string().nullable() })),
  jobs: z.array(
    view({
      job: z.string(),
      ...Aggregate,
      unreported: Amount,
      routes: z.array(z.string()).optional(),
    }),
  ),
  topRuns: z.array(
    view({
      runId: z.string().nullable(),
      at: Amount,
      botId: z.string().nullable(),
      chatId: z.string(),
      kind: z.string().nullable(),
      model: z.string().nullable(),
      amountMicros: Amount,
      tokens: Amount,
      metered: z.boolean(),
    }),
  ),
});

export function parseUsage(input: unknown): Report {
  const result = Usage.safeParse(input);
  if (!result.success) throw new Error('Couldn’t read the usage report.');
  return result.data;
}
