import { useId, useState, type FormEvent } from 'react';
import { cn } from '@/lib';
import { setRankingsKey, type OpenRouterSettings } from '@/data';
import { fieldClass, focusOnMount, primaryButton, quietButton, type useAction } from '@/forms';
import { KeyHelp } from './KeyHelp';

const AA_KEYS_URL = 'https://artificialanalysis.ai/api-key-management-redirect';

export function AaKeyForm({
  replacing,
  action,
  apply,
  onDone,
}: {
  replacing: boolean;
  action: ReturnType<typeof useAction>;
  apply: (send: () => Promise<OpenRouterSettings>) => Promise<void>;
  onDone: () => void;
}) {
  const [value, setValue] = useState('');
  const fieldId = useId();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const key = value;
    setValue('');
    void action
      .run('aa-key', () => apply(() => setRankingsKey(key)))
      .then((saved) => {
        if (saved) onDone();
      });
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2 px-4 py-3">
      <label htmlFor={fieldId} className="text-sm text-muted-foreground">
        {replacing ? 'New Artificial Analysis API key' : 'Artificial Analysis API key'}
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          id={fieldId}
          type="password"
          autoComplete="off"
          spellCheck={false}
          maxLength={300}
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
            {action.pending === 'aa-key' ? 'Checking…' : 'Check and save'}
          </button>
          <button
            type="button"
            className={cn(quietButton, 'h-9')}
            disabled={action.pending === 'aa-key'}
            onClick={() => {
              setValue('');
              onDone();
            }}
          >
            Cancel
          </button>
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        Botroom checks it with Artificial Analysis, then stores it encrypted for the whole
        workspace.
      </p>
      <KeyHelp
        url={AA_KEYS_URL}
        steps={[
          'Sign in to Artificial Analysis (a free account works).',
          'Open API key management and create a key.',
          'Copy the key and paste it here.',
        ]}
        cost="Free. The free tier allows 100 requests a day; Botroom uses about one."
      />
    </form>
  );
}
