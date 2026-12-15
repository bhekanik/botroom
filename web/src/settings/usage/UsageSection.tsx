import { Group, Row, SectionTitle, quietButton, useAction } from '@/forms';
import { Skeleton } from '@/components/ui/skeleton';
import { UsageMonthPicker } from './UsageMonthPicker';
import { UsageReport } from './UsageReport';
import { useUsageMonth } from './use-usage-month';

export function UsageSection() {
  const month = useUsageMonth();
  const { query } = month;
  const action = useAction();
  const usage = query.data;
  return (
    <div className="flex flex-col gap-6">
      <SectionTitle>Usage & limits</SectionTitle>
      <UsageMonthPicker month={month} />
      {!usage && query.isPending && <Loading />}
      {!usage && query.isError && (
        <Group>
          <Row label="Couldn’t load usage" help={query.error.message}>
            <button type="button" className={quietButton} onClick={() => void query.refetch()}>
              Try again
            </button>
          </Row>
        </Group>
      )}
      {usage && <UsageReport usage={usage} month={month} action={action} />}
    </div>
  );
}

function Loading() {
  return (
    <div aria-label="Loading usage" className="flex flex-col gap-3">
      <div className="grid gap-2 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-28 rounded-[14px]" />
        ))}
      </div>
      <Skeleton className="h-64 rounded-[14px]" />
    </div>
  );
}
