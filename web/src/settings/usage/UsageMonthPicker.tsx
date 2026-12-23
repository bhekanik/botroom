import { ChevronLeft, ChevronRight } from 'lucide-react';
import { monthLabel } from '@/data';
import type { useUsageMonth } from './use-usage-month';
import { Button } from '@/components/ui/button';

export function UsageMonthPicker({
  month: { shown, go, atOldest, atCurrent, browsing, showCurrent },
}: {
  month: ReturnType<typeof useUsageMonth>;
}) {
  return (
    <div className="flex items-center justify-between gap-3 pt-1">
      <div className="flex items-center gap-1">
        <Button
          aria-label="Previous month"
          disabled={atOldest}
          onClick={() => go(-1)}
          variant="ghost"
          size="icon"
        >
          <ChevronLeft className="size-4" strokeWidth={1.75} />
        </Button>
        <h3 aria-live="polite" className="min-w-36 text-center text-base font-medium tabular">
          {shown ? monthLabel(shown) : 'This month'}
        </h3>
        <Button
          aria-label="Next month"
          disabled={atCurrent}
          onClick={() => go(1)}
          variant="ghost"
          size="icon"
        >
          <ChevronRight className="size-4" strokeWidth={1.75} />
        </Button>
      </div>
      {browsing && (
        <Button variant="outline" onClick={showCurrent}>
          This month
        </Button>
      )}
    </div>
  );
}
