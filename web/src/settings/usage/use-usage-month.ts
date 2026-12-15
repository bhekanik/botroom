import { useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  addFixedCost,
  readUsage,
  removeFixedCost,
  setBudget,
  openRouterKey,
  shiftMonth,
  usageKey,
  type Usage,
} from '@/data';
import type { CostChange } from './Budgets';

const OLDEST_MONTHS = 24;

function useApplyCost() {
  const client = useQueryClient();
  return async (change: CostChange) => {
    const next = await (change.kind === 'budget'
      ? setBudget(change.body)
      : change.kind === 'fixed'
        ? addFixedCost(change.body)
        : removeFixedCost(change.id));
    client.setQueryData(usageKey(null), next);
    await client.invalidateQueries({
      queryKey: ['usage'],
      predicate: (q) => q.queryKey[1] !== 'current',
    });
    if (change.kind === 'budget' && change.body.source === 'openrouter')
      await client.invalidateQueries({ queryKey: openRouterKey });
  };
}

export function useUsageMonth() {
  const [month, setMonth] = useState<string | null>(null);
  const query = useQuery<Usage, Error, Usage, ReturnType<typeof usageKey>>({
    queryKey: usageKey(month),
    queryFn: ({ signal }) => readUsage(month, signal),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    retry: false,
  });
  const current = query.data?.currentMonth ?? null;
  const shown = month ?? current;
  const go = (by: number) => {
    if (!shown || !current) return;
    const next = shiftMonth(shown, by);
    setMonth(next === current ? null : next);
  };
  const oldest = current ? shiftMonth(current, -OLDEST_MONTHS) : null;
  return {
    query,
    shown,
    go,
    atOldest: !shown || shown === oldest,
    atCurrent: !shown || shown === current,
    browsing: month !== null,
    showCurrent: () => setMonth(null),
    apply: useApplyCost(),
  };
}
