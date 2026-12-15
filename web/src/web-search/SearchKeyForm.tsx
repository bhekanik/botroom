import { useId, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { cn, keyed } from '@/lib';
import { fieldClass, InlineError, primaryButton, quietButton } from '@/forms';
import { focusOnMount, useAction } from '@/forms';
import { keysLink, saveSearchKey, webSearchKey, type WebSearchSettings } from './web-search-api';

export function SearchKeySteps({ settings }: { settings: WebSearchSettings }) {
  const link = keysLink(settings.setup.keysUrl);
  return (
    <div className="flex flex-col gap-2">
      <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm leading-[22px] text-foreground/90">
        {keyed(settings.setup.steps, (step) => step).map(({ key, item }) => (
          <li key={key} className="pl-1">
            {item}
          </li>
        ))}
      </ol>
      {settings.setup.cost && (
        <p className="text-sm text-muted-foreground">What it costs: {settings.setup.cost}</p>
      )}
      {link && (
        <a
          href={link}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-8 w-fit items-center gap-1.5 rounded-[8px] border border-border px-3 text-sm font-medium text-foreground transition-colors duration-[120ms] hover:bg-accent"
        >
          {settings.setup.linkLabel}
          <ExternalLink aria-hidden className="size-3.5" strokeWidth={1.75} />
        </a>
      )}
    </div>
  );
}

export function SearchKeyForm({
  settings,
  replacing = false,
  onDone,
  onCancel,
}: {
  settings: WebSearchSettings;
  replacing?: boolean;
  onDone: () => void;
  onCancel?: () => void;
}) {
  const client = useQueryClient();
  const action = useAction();
  const [value, setValue] = useState('');
  const fieldId = useId();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const key = value;
    void action
      .run('key', async () =>
        client.setQueryData(webSearchKey, await saveSearchKey(settings.provider, key)),
      )
      .then((saved) => {
        if (!saved) return;
        setValue('');
        onDone();
      });
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2" data-search-key-form>
      <label htmlFor={fieldId} className="text-sm text-muted-foreground">
        {replacing ? `New ${settings.label} API key` : `${settings.label} API key`}
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          id={fieldId}
          type="password"
          autoComplete="off"
          spellCheck={false}
          maxLength={220}
          placeholder="tvly-…"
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
            {action.pending === 'key' ? 'Checking…' : 'Check and save'}
          </button>
          {onCancel && (
            <button
              type="button"
              className={cn(quietButton, 'h-9')}
              disabled={action.pending === 'key'}
              onClick={() => {
                setValue('');
                onCancel();
              }}
            >
              Cancel
            </button>
          )}
        </div>
      </div>
      <InlineError message={action.error} className="px-0" />
      <p className="text-sm text-muted-foreground">
        Botroom checks it with {settings.label}, then stores it encrypted. Only your requests use
        it, and you’ll only see its last four characters.
      </p>
    </form>
  );
}
