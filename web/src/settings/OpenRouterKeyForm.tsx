import { useId, useState, type FormEvent } from 'react';
import { setOpenRouterKey } from '@/data';
import { focusOnMount } from '@/forms';
import { KeyHelp } from './KeyHelp';
import { type OpenRouterAction as Action, type OpenRouterApply as Apply } from './use-openrouter';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';

const KEYS_URL = 'https://openrouter.ai/keys';

export function KeyForm({
  replacing,
  action,
  apply,
  onDone,
}: {
  replacing: boolean;
  action: Action;
  apply: Apply;
  onDone: () => void;
}) {
  const [value, setValue] = useState('');
  const fieldId = useId();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const key = value;
    setValue('');
    void action
      .run('key', () => apply(() => setOpenRouterKey(key)))
      .then((saved) => {
        if (saved) onDone();
      });
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2 px-4 py-3">
      <Label htmlFor={fieldId}>{replacing ? 'New OpenRouter API key' : 'OpenRouter API key'}</Label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id={fieldId}
          type="password"
          autoComplete="off"
          spellCheck={false}
          maxLength={300}
          placeholder="sk-or-…"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          ref={focusOnMount}
        />
        <div className="flex shrink-0 gap-2">
          <Button type="submit" size="lg" disabled={!!action.pending || !value.trim()}>
            {action.pending === 'key' ? 'Checking…' : 'Check and save'}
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
      <p className="text-sm text-muted-foreground">
        Botroom checks it with OpenRouter, then stores it encrypted. You’ll only see its last four
        characters.
      </p>
      <KeyHelp
        url={KEYS_URL}
        steps={[
          'Sign in to OpenRouter and open Keys.',
          'Choose Create Key and name it Botroom. Set a credit limit there if you want a ceiling.',
          'Add credits under Credits first; usage is prepaid. Copy the key. It starts sk-or-.',
        ]}
        cost="You pay each model’s price per token from your credits."
      />
    </form>
  );
}
