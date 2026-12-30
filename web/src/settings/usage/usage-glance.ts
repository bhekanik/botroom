import type { Usage } from '@/data';

export function spendAgainstLimits(usage: Usage) {
  const { overall } = usage;
  if (overall.capMicros !== null)
    return {
      overall: true,
      cap: overall.capMicros,
      spent: overall.spentMicros,
      state: overall.state,
      shared: usage.householdUse.reduce((sum, row) => sum + row.amountMicros, 0),
    };
  const capped = usage.budgets.filter((budget) => budget.capMicros !== null);
  const worst = (['reached', 'warning'] as const).find((state) =>
    capped.some((budget) => budget.state === state),
  );
  return {
    overall: false,
    cap: capped.reduce((sum, budget) => sum + (budget.capMicros ?? 0), 0),
    spent: capped.reduce((sum, budget) => sum + budget.spentMicros, 0),
    state: worst ?? ('ok' as const),
    shared: 0,
  };
}

export function computerSeconds(usage: Usage) {
  return {
    cloud: usage.daily.reduce((sum, row) => sum + (row.seconds.cloud_computer ?? 0), 0),
    local: usage.daily.reduce((sum, row) => sum + (row.seconds.worker_computer ?? 0), 0),
  };
}
