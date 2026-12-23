import { Group, Row, SectionTitle, useAction } from '@/forms';
import { Skeleton } from '@/components/ui/skeleton';
import { UsageMonthPicker } from './UsageMonthPicker';
import { UsageReport } from './UsageReport';
import { useUsageMonth } from './use-usage-month';
import { Button } from '@/components/ui/button';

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
            <Button variant="outline" onClick={() => void query.refetch()}>
              Try again
            </Button>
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
