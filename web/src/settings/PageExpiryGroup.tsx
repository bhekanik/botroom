import { DAYS_CHOICES, usePageExpiry, type ExpiryDays } from '@/bot-pages';
import { errorMessage } from '@/data';
import { useState } from 'react';
import { Group, InlineError, QuietSelect, Row, quietButton, type Option } from '@/forms';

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
          disabled={expiry.days === null || expiry.failed || expiry.pending}
          onChange={save}
        />
      </Row>
      {expiry.failed && (
        <Row label="Couldn’t load how long to keep pages.">
          <button
            type="button"
            className={quietButton}
            disabled={expiry.fetching}
            onClick={() => void expiry.retry()}
          >
            Try again
          </button>
        </Row>
      )}
      <InlineError message={problem} className="px-4 pb-3" />
    </Group>
  );
}
