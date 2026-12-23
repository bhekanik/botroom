import { DAYS_CHOICES, usePageExpiry, type ExpiryDays } from '@/bot-pages';
import { errorMessage } from '@/data';
import { useState } from 'react';
import { Group, InlineError, QuietSelect, Row, type Option } from '@/forms';
import { Button } from '@/components/ui/button';

const OPTIONS: Option<ExpiryDays>[] = DAYS_CHOICES.map((days) => ({
  value: days,
  label: `${days} days`,
}));

export function PageExpiryGroup() {
  const expiry = usePageExpiry();
  const [problem, setProblem] = useState('');
  const save = (days: ExpiryDays) => {
    setProblem('');
    expiry.save(days).catch((error: unknown) => setProblem(errorMessage(error)));
  };
  return (
    <Group title="Pages">
      <Row
        label="Keep pages for"
        help="Time starts from the latest version. Choose Keep on a page to keep it indefinitely."
      >
        <QuietSelect
          label="Keep pages for"
          value={expiry.pending ? expiry.saving : expiry.days}
          options={OPTIONS}
          placeholder={expiry.loading ? 'Loading…' : 'Unavailable'}
          disabled={expiry.days === null || expiry.failed}
          saving={expiry.pending}
          onChange={save}
        />
      </Row>
      {expiry.failed && (
        <Row label="Couldn’t load how long to keep pages.">
          <Button variant="outline" disabled={expiry.fetching} onClick={() => void expiry.retry()}>
            Try again
          </Button>
        </Row>
      )}
      <InlineError message={problem} className="px-4 pb-3" />
    </Group>
  );
}
