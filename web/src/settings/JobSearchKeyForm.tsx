import { useId, useState, type FormEvent } from 'react';
import { FIRECRAWL_SECRET, addSecret, replaceSecret } from '@/data';
import { cn } from '@/lib';
import { fieldClass, focusOnMount, primaryButton, quietButton, type useAction } from '@/forms';
import { KeyHelp } from './KeyHelp';
import { FIRECRAWL_HOST, FIRECRAWL_KEYS_URL } from './job-search-data';
import type { Vault } from './secrets-data';

export function JobSearchKeyForm({
  replacing,
  secretField,
  action,
  apply,
  onDone,
}: {
  replacing: boolean;
  secretField: string;
  action: ReturnType<typeof useAction>;
  apply: (change: Promise<Vault>) => Promise<void>;
  onDone: () => void;
}) {
  const [value, setValue] = useState('');
  const fieldId = useId();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const key = value.trim();
    setValue('');
    void action
      .run('key', () =>
        apply(
          replacing
            ? replaceSecret(FIRECRAWL_SECRET, { values: { [secretField]: key } })
            : addSecret({
                name: FIRECRAWL_SECRET,
                label: 'Firecrawl API key',
                purpose: 'Search roles, hiring contacts and public context',
                use: { hosts: [FIRECRAWL_HOST], commands: [] },
                botIds: [],
                allBots: true,
                values: { value: key },
              }),
        ),
      )
      .then((saved) => {
        if (saved) onDone();
      });
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2 px-4 py-3">
      <label htmlFor={fieldId} className="text-sm text-muted-foreground">
        {replacing ? 'New Firecrawl API key' : 'Firecrawl API key'}
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          id={fieldId}
          type="password"
          autoComplete="off"
          spellCheck={false}
          maxLength={300}
          placeholder="fc-…"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          className={fieldClass}
          ref={focusOnMount}
        />
        <div className="flex shrink-0 gap-2">
          <button
            type="submit"
            className={cn(primaryButton, 'h-9')}
            disabled={!!action.pending || !value.trim()}
          >
            {action.pending === 'key' ? 'Saving…' : 'Save'}
          </button>
          <button
            type="button"
            className={cn(quietButton, 'h-9')}
            disabled={action.pending === 'key'}
            onClick={() => {
              setValue('');
              onDone();
            }}
          >
            Cancel
          </button>
        </div>
      </div>
      <KeyHelp
        url={FIRECRAWL_KEYS_URL}
        steps={[
          'Open firecrawl.dev and sign in, or create an account.',
          'Use a team with Alexandria access. The keyless free tier does not include it.',
          'Copy an API key. It starts with fc-.',
        ]}
      />
    </form>
  );
}
