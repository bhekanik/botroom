import { ChevronLeft, ChevronRight } from 'lucide-react';
import { monthLabel } from '@/data';
import { quietButton } from '@/forms';
import type { useUsageMonth } from './use-usage-month';

export function UsageMonthPicker({
  month: { shown, go, atOldest, atCurrent, browsing, showCurrent },
}: {
  month: ReturnType<typeof useUsageMonth>;
}) {
  return (
    <div className="flex items-center justify-between gap-3 pt-1">
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-label="Previous month"
          disabled={atOldest}
          onClick={() => go(-1)}
          className="flex size-8 items-center justify-center rounded-[8px] text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground disabled:opacity-40 disabled:pointer-events-none"
        >
          <ChevronLeft className="size-4" strokeWidth={1.75} />
        </button>
        <h3 aria-live="polite" className="min-w-36 text-center text-base font-medium tabular">
          {shown ? monthLabel(shown) : 'This month'}
        </h3>
        <button
          type="button"
          aria-label="Next month"
          disabled={atCurrent}
          onClick={() => go(1)}
          className="flex size-8 items-center justify-center rounded-[8px] text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground disabled:opacity-40 disabled:pointer-events-none"
        >
          <ChevronRight className="size-4" strokeWidth={1.75} />
        </button>
      </div>
      {browsing && (
        <button type="button" className={quietButton} onClick={showCurrent}>
          This month
        </button>
      )}
    </div>
  );
}
