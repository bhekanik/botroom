import { useId, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { keyed } from '@/lib';
import { InlineError } from '@/forms';
import { focusOnMount, useAction } from '@/forms';
import { keysLink, saveSearchKey, webSearchKey, type WebSearchSettings } from './web-search-api';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { buttonVariants } from '@/components/ui/button-variants';
import { cn } from '@/lib';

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
          className={cn(buttonVariants({ variant: 'outline' }), 'w-fit')}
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
  settings: Pick<WebSearchSettings, 'provider' | 'label'>;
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
      <Label htmlFor={fieldId}>
        {replacing ? `New ${settings.label} API key` : `${settings.label} API key`}
      </Label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          id={fieldId}
          type="password"
          autoComplete="off"
          spellCheck={false}
          maxLength={settings.provider === 'treg' ? 2000 : 220}
          placeholder={settings.provider === 'treg' ? 'treg_…' : 'tvly-…'}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          ref={focusOnMount}
        />
        <div className="flex shrink-0 gap-2">
          <Button type="submit" size="lg" disabled={!!action.pending || !value.trim()}>
            {action.pending === 'key' ? 'Checking…' : 'Check and save'}
          </Button>
          {onCancel && (
            <Button
              variant="outline"
              size="lg"
              disabled={action.pending === 'key'}
              onClick={() => {
                setValue('');
                onCancel();
              }}
            >
              Cancel
            </Button>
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
