import { useId, useState, type FormEvent } from 'react';
import { ExternalLink } from 'lucide-react';
import { cn } from '@/lib';
import { Field, inputClass, textareaClass } from '@/forms';
import { primaryButton, quietButton } from '@/forms';
import { type VoiceProvider } from '@/voice';

export function GetAKey({ provider }: { provider: VoiceProvider }) {
  const { setup } = provider;
  return (
    <section aria-label="How to set this up" className="flex flex-col gap-2">
      <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm marker:text-muted-foreground">
        {setup.steps.map((step) => (
          <li key={step} className="wrap-anywhere pl-1">
            {COMMAND.test(step) ? <Command text={step} /> : step}
          </li>
        ))}
      </ol>
      {provider.caveat && <p className="text-sm text-foreground">{provider.caveat}</p>}
      <p className="text-sm text-muted-foreground">What it costs: {setup.cost}</p>
      {setup.keysUrl && (
        <a
          href={setup.keysUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-8 w-fit items-center gap-1.5 rounded-[8px] border border-border px-3 text-sm font-medium transition-colors duration-[120ms] hover:bg-accent"
        >
          {setup.linkLabel ?? (provider.selfHosted ? 'Open the guide' : 'Get a key')}
          <ExternalLink aria-hidden className="size-3.5" strokeWidth={1.75} />
        </a>
      )}
    </section>
  );
}

const COMMAND = /: (docker run|uv tool install) /;
function Command({ text }: { text: string }) {
  const at = text.search(COMMAND);
  return (
    <>
      {text.slice(0, at + 1)}
      <code className="mt-1 block rounded-[8px] bg-background/70 p-2 font-mono text-xs select-all">
        {text.slice(at + 2)}
      </code>
    </>
  );
}

export function KeyForm({
  provider,
  connected,
  last4,
  busy,
  onSave,
  onRemove,
}: {
  provider: VoiceProvider;
  connected: boolean;
  last4: string | null;
  busy: boolean;
  onSave: (key: string) => Promise<boolean>;
  onRemove: () => void;
}) {
  const [editing, setEditing] = useState(() => !connected);
  const [value, setValue] = useState('');
  const id = useId();
  const multiline = provider.credential === 'google-cloud';
  const label = provider.credentialLabel ?? 'API key';
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy || !value.trim()) return;
    void onSave(value).then((saved) => {
      if (saved) {
        setValue('');
        setEditing(false);
      }
    });
  };
  if (!editing && connected) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-[10px] bg-muted/55 px-3 py-2">
        <p className="text-sm">
          {label} ending {last4 ?? '····'}. Only your requests use it.
        </p>
        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            className={quietButton}
            disabled={busy}
            onClick={() => setEditing(true)}
          >
            Replace
          </button>
          <button type="button" className={quietButton} disabled={busy} onClick={onRemove}>
            Remove
          </button>
        </div>
      </div>
    );
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <Field
        label={connected ? `New ${label.toLowerCase()}` : label}
        htmlFor={id}
        hint="Botroom checks it with the provider, then stores it encrypted. You’ll only see its last four characters."
      >
        {multiline ? (
          <textarea
            id={id}
            rows={5}
            autoComplete="off"
            spellCheck={false}
            maxLength={12000}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder='{ "type": "service_account", … }'
            className={cn(textareaClass, 'font-mono text-xs')}
          />
        ) : (
          <input
            id={id}
            type="password"
            autoComplete="off"
            spellCheck={false}
            maxLength={300}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            className={inputClass}
          />
        )}
      </Field>
      <div className="flex gap-2">
        <button type="submit" className={cn(primaryButton, 'h-9')} disabled={busy || !value.trim()}>
          {busy ? 'Checking…' : 'Check and save'}
        </button>
        {connected && (
          <button
            type="button"
            className={cn(quietButton, 'h-9')}
            disabled={busy}
            onClick={() => {
              setValue('');
              setEditing(false);
            }}
          >
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
