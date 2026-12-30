import { tokensOf } from './costs.ts';
import type { Costs } from './costs.ts';
import { budgetState, OVERALL } from './cost-budgets.ts';
import type { BudgetState, CostBudgets } from './cost-budgets.ts';
import type { UnknownSpendHold } from './personal-spend-holds.ts';
import type { Micros, Month, Seconds, Timestamp, TokenCount } from './units.ts';
import { monthOf, monthRange, shiftMonth, zoneOf } from './usage-calendar.ts';
import {
  emptyTotals,
  InTransaction,
  JOBS,
  PLANS,
  unsavedTallies,
  usageTallies,
} from './usage-tally.ts';
import type { UsageTallies, UsageTotals } from './usage-tally.ts';
export { JOBS, MONEY_SOURCES, PLANS, TIME_SOURCES, TOKEN_SOURCES } from './usage-tally.ts';
export type { UsageTotals } from './usage-tally.ts';
export {
  currentMonthStart,
  localDay,
  localMidnight,
  monthOf,
  monthRange,
  shiftMonth,
  todayStart,
  validMonth,
  zoneOf,
} from './usage-calendar.ts';
export type { MonthDay, MonthRange } from './usage-calendar.ts';

export type BudgetLine = {
  source: string;
  capMicros: Micros | null;
  spentMicros: Micros;
  state: BudgetState;
};
type OverallBudget = Omit<BudgetLine, 'source'> & {
  unknownHolds?: (UnknownSpendHold & { source: string })[];
};
export type UsageReportInput = {
  costs: Costs;
  budgets: CostBudgets;
  account: string;
  owner?: boolean;
  month?: Month | null;
  timezone?: unknown;
  now?: Timestamp;
  caps?: {
    openrouterCap?: (account: string) => Micros | null;
    cloudMetered?: boolean;
    speech?: boolean;
    webSearch?: boolean;
  };
  nameOf?: (account: string) => string | null;
};

export function usageReport(input: UsageReportInput) {
  try {
    return buildReport(input, usageTallies(input.costs));
  } catch (error) {
    if (!(error instanceof InTransaction)) throw error;
    return buildReport(input, unsavedTallies(input.costs));
  }
}

function buildReport(
  {
    costs,
    budgets,
    account,
    owner,
    month,
    timezone,
    now = Date.now(),
    caps = {},
    nameOf = () => null,
  }: UsageReportInput,
  tallies: UsageTallies,
) {
  const zone = zoneOf(timezone);
  const current = monthOf(now, zone);
  const viewed = month ?? current;
  const range = monthRange(viewed, zone);
  const isCurrent = viewed === current;
  if (range.from > now) throw new Error('That month hasn’t started yet.');
  const previous = monthRange(shiftMonth(viewed, -1), zone);
  const elapsed = isCurrent ? now - range.from : range.to - range.from;
  const previousEnd = isCurrent ? Math.min(previous.to, previous.from + elapsed) : previous.to;

  const fixedDaily = owner ? budgets.daily(account, range.days) : range.days.map(() => 0);
  const fixedPrevious = owner
    ? budgets
        .daily(
          account,
          previous.days.filter((day) => day.from < previousEnd),
        )
        .reduce((sum, value) => sum + value, 0)
    : 0;
  const todayIndex = isCurrent
    ? range.days.findIndex((day) => day.from <= now && now < day.to)
    : range.days.length - 1;
  const fixedSoFar = fixedDaily.map((value, index) => (index <= todayIndex ? value : 0));

  const tally = tallies.month(account, zone, range).view();
  const earlier = tallies.month(account, zone, previous).before(previousEnd);
  const totals = tally.totals,
    before = earlier.totals;
  const plans = PLANS.map((plan) => ({
    ...plan,
    tokens: tally.plans.get(plan.id)!.tokens,
    previousTokens: earlier.plans.get(plan.id)!,
    unreported: tally.plans.get(plan.id)!.unreported,
  }));
  const daily = range.days.map((day, index) => {
    const counted = tally.daily[index]!;
    const money: Record<string, Micros> = {
      ...counted.money,
      manual: fixedSoFar[index]! + counted.money.manual!,
    };
    return { day: day.key, money, tokens: counted.tokens, seconds: counted.seconds };
  });
  const jobs = tally.jobs;
  const fixedTotal = fixedSoFar.reduce((sum, value) => sum + value, 0);
  totals.moneyMicros += fixedTotal;
  before.moneyMicros += fixedPrevious;
  if (fixedTotal)
    jobs.set('fixed', {
      job: 'fixed',
      amountMicros: fixedTotal,
      tokens: 0,
      seconds: 0,
      events: 0,
      unreported: 0,
    });

  const thisMonth = isCurrent ? null : tallies.month(account, zone, monthRange(current, zone));
  const currentFrom = monthRange(current, zone).from;
  const sharedKeySpend = (source?: string): Micros =>
    account === budgets.owner
      ? costs.viaOwnerTotal({ from: currentFrom, to: now + 1, source, metered: !source })
      : 0;
  const spentThisMonth = (source: string): Micros =>
    (thisMonth ? thisMonth.spentUntil(now + 1, (spent) => spent === source) : tally.spent(source)) +
    sharedKeySpend(source);
  const budgetList: BudgetLine[] = [];
  if (caps.openrouterCap) {
    const cap = caps.openrouterCap(account),
      spent = spentThisMonth('openrouter');
    budgetList.push({
      source: 'openrouter',
      capMicros: cap,
      spentMicros: spent,
      state: budgetState(spent, cap),
    });
  }
  const speechCap = budgets.cap(account, 'speech'),
    speechSpent = spentThisMonth('speech');
  if (caps.speech || speechCap !== null || speechSpent > 0)
    budgetList.push({
      source: 'speech',
      capMicros: speechCap,
      spentMicros: speechSpent,
      state: budgetState(speechSpent, speechCap),
    });
  const searchCap = budgets.cap(account, 'web_search'),
    searchSpent = spentThisMonth('web_search');
  if (caps.webSearch || searchCap !== null || searchSpent > 0)
    budgetList.push({
      source: 'web_search',
      capMicros: searchCap,
      spentMicros: searchSpent,
      state: budgetState(searchSpent, searchCap),
    });
  if (caps.cloudMetered) {
    const cap = budgets.cap(account, 'cloud_computer'),
      spent = spentThisMonth('cloud_computer');
    budgetList.push({
      source: 'cloud_computer',
      capMicros: cap,
      spentMicros: spent,
      state: budgetState(spent, cap),
    });
  }

  const overallCap = budgets.cap(account, OVERALL),
    overallSpent =
      (thisMonth ?? tallies.month(account, zone, range)).spentUntil(
        now + 1,
        (_source, metered) => metered,
      ) + sharedKeySpend();
  const overall: OverallBudget = {
    capMicros: overallCap,
    spentMicros: overallSpent,
    state: budgetState(overallSpent, overallCap),
  };
  const unknownHolds = budgets.unknownHolds(account);
  if (unknownHolds.length) overall.unknownHolds = unknownHolds;

  const bounds = { from: range.from, to: isCurrent ? now + 1 : range.to, end: range.to };
  let workspace: UsageTotals | null = null;
  if (owner) {
    workspace = emptyTotals();
    for (const row of tallies.windows.workspace(bounds)) {
      workspace.moneyMicros += row.amountMicros;
      workspace.tokens += tokensOf(row.quantity);
      workspace.computerSeconds += row.quantity.seconds || 0;
      workspace.events += row.events;
    }
    workspace.moneyMicros += fixedTotal;
  }

  const householdUse = owner
    ? tallies.windows.ownerUse(bounds).map((row) => ({
        account: row.account,
        name: nameOf(row.account),
        source: row.source,
        calls: row.calls,
        amountMicros: row.amountMicros,
      }))
    : [];

  return {
    month: viewed,
    currentMonth: current,
    timezone: zone,
    from: range.from,
    to: range.to,
    today: isCurrent ? range.days[todayIndex]!.key : null,
    previousMonth: previous.month,
    comparedTo: isCurrent ? 'same_time_last_month' : 'last_month',
    owner: !!owner,
    totals,
    previous: before,
    plans,
    daily,
    bots: tally.bots,
    jobs: JOBS.filter((job) => jobs.has(job)).map((job) => jobs.get(job)!),
    topRuns: tally.topRuns,
    budgets: budgetList,
    overall,
    fixed: owner ? budgets.fixed(account).filter((row) => row.endsAt === null) : [],
    workspace,
    householdUse,
  };
}
