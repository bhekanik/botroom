import { useId, useState, type FormEvent } from 'react';
import { FIRECRAWL_SECRET, addSecret, replaceSecret } from '@/data';
import { focusOnMount, type useAction } from '@/forms';
import { KeyHelp } from './KeyHelp';
import { FIRECRAWL_HOST, FIRECRAWL_KEYS_URL } from './job-search-data';
import type { Vault } from './secrets-data';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';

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
      <Label htmlFor={fieldId}>{replacing ? 'New Firecrawl API key' : 'Firecrawl API key'}</Label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id={fieldId}
          type="password"
          autoComplete="off"
          spellCheck={false}
          maxLength={300}
          placeholder="fc-…"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          ref={focusOnMount}
        />
        <div className="flex shrink-0 gap-2">
          <Button type="submit" size="lg" disabled={!!action.pending || !value.trim()}>
            {action.pending === 'key' ? 'Saving…' : 'Save'}
          </Button>
          <Button
            variant="outline"
            size="lg"
            disabled={action.pending === 'key'}
            onClick={() => {
              setValue('');
              onDone();
            }}
          >
            Cancel
          </Button>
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
