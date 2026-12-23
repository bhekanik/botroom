import { cn } from '@/lib';
import { isEmpty, monthLabel, type Usage } from '@/data';
import { InlineError, type useAction } from '@/forms';
import { AtAGlance } from './AtAGlance';
import { Budgets } from './Budgets';
import { DayByDay } from './DayByDay';
import { ByBot, ByJob, TopRuns } from './UsageBotBreakdown';
import { UsageEmpty } from './UsageEmpty';
import type { useUsageMonth } from './use-usage-month';

export function UsageReport({
  usage,
  month: { query, shown, apply },
  action,
}: {
  usage: Usage;
  month: ReturnType<typeof useUsageMonth>;
  action: ReturnType<typeof useAction>;
}) {
  const empty = isEmpty(usage);
  return (
    <div
      className={cn(
        'flex flex-col gap-8 transition-opacity duration-[120ms]',
        query.isPlaceholderData && 'opacity-60',
      )}
      aria-busy={query.isFetching}
    >
      {query.isError && (
        <InlineError
          message={`Couldn’t load ${shown ? monthLabel(shown) : 'that month'}. ${query.error.message}`}
        />
      )}
      {empty ? <UsageEmpty usage={usage} /> : <AtAGlance usage={usage} />}
      <Budgets usage={usage} action={action} apply={apply} />
      {empty ? null : (
        <>
          <DayByDay usage={usage} />
          <ByBot usage={usage} />
          <ByJob usage={usage} />
          <TopRuns usage={usage} />
        </>
      )}
    </div>
  );
}
