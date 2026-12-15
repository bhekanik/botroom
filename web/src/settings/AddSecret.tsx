import { useId, useState, type FormEvent } from 'react';
import { Lock } from 'lucide-react';
import { cn } from '@/lib';
import {
  KIND_FIELDS,
  SECRET_NAME,
  nameFromLabel,
  splitList,
  splitPrograms,
  type SecretKind,
  type Vault,
} from './secrets-data';
import { SecretBotsField } from './SecretBots';
import { InlineError, fieldClass, focusOnMount, primaryButton, quietButton } from '@/forms';
import type { useAction } from '@/forms';
import type { SecretAdd } from '../../../contracts/generated/api-types.generated.ts';

type Action = ReturnType<typeof useAction>;
const KINDS: { value: SecretKind; label: string }[] = [
  { value: 'key', label: 'Key or token' },
  { value: 'login', label: 'Login' },
];

export function AddSecretForm({
  vault,
  action,
  add,
  onSaved,
  onCancel,
}: {
  vault: Vault;
  action: Action;
  add: (body: SecretAdd) => Promise<void>;
  onSaved: (name: string) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [label, setLabel] = useState('');
  const [typedName, setTypedName] = useState<string | null>(null);
  const [purpose, setPurpose] = useState('');
  const [kind, setKind] = useState<SecretKind>('key');
  const [values, setValues] = useState<Record<string, string>>({});
  const [hosts, setHosts] = useState('');
  const [programs, setPrograms] = useState('');
  const [botIds, setBotIds] = useState<string[]>([]);
  const [allBots, setAllBots] = useState(false);
  const name = typedName ?? nameFromLabel(label);
  const fields = KIND_FIELDS[kind] ?? [
    { name: 'value', label: label.trim() || 'Value', secret: true },
  ];
  const nameProblem =
    name && !SECRET_NAME.test(name)
      ? 'Start with a letter; use lowercase letters, digits and underscores.'
      : null;
  const complete =
    !!label.trim() &&
    SECRET_NAME.test(name) &&
    fields.every((field) => (values[field.name] ?? '').length > 0);
  const saving = action.pending === 'add';

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!complete || action.pending) return;
    const sent: Record<string, string> = {};
    for (const field of fields) sent[field.name] = values[field.name] ?? '';
    setValues({});
    const body: SecretAdd = {
      name,
      label: label.trim(),
      purpose: purpose.trim(),
      use: { hosts: splitList(hosts), commands: splitPrograms(programs) },
      botIds,
      allBots,
      values: sent,
    };
    const shape = KIND_FIELDS[kind];
    if (shape) body.fields = shape;
    void action
      .run('add', () => add(body))
      .then((saved) => {
        if (saved) onSaved(name);
      });
  };
  const chooseKind = (next: SecretKind) => {
    setKind(next);
    setValues({});
  };

  return (
    <form
      onSubmit={submit}
      aria-label="Add a secret"
      className="flex flex-col gap-4 rounded-[14px] border border-border bg-card p-4 text-card-foreground animate-rise"
    >
      <h3 className="text-lg font-[550]">Add a secret</h3>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-label`} className="text-sm text-foreground/90">
            Label
          </label>
          <input
            id={`${id}-label`}
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            maxLength={80}
            ref={focusOnMount}
            autoComplete="off"
            placeholder="GitHub token"
            className={fieldClass}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-name`} className="text-sm text-foreground/90">
            Name bots use
          </label>
          <input
            id={`${id}-name`}
            value={name}
            onChange={(event) => setTypedName(event.target.value)}
            maxLength={48}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            placeholder="github_token"
            aria-invalid={!!nameProblem}
            aria-describedby={`${id}-name-help`}
            className={cn(fieldClass, 'font-mono text-sm')}
          />
          <p
            id={`${id}-name-help`}
            className={cn('text-xs', nameProblem ? 'text-destructive' : 'text-muted-foreground')}
          >
            {nameProblem ?? (
              <>
                Bots write <span className="font-mono">{`{{secret:${name || 'name'}}}`}</span>
              </>
            )}
          </p>
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-purpose`} className="text-sm text-foreground/90">
          What it’s for <span className="text-muted-foreground">(optional)</span>
        </label>
        <input
          id={`${id}-purpose`}
          value={purpose}
          onChange={(event) => setPurpose(event.target.value)}
          maxLength={300}
          autoComplete="off"
          placeholder="Open pull requests on my repositories"
          className={fieldClass}
        />
      </div>

      <fieldset className="flex flex-col gap-2.5">
        <legend className="mb-1.5 text-sm text-foreground/90">What to save</legend>
        <div className="flex w-full rounded-[10px] bg-muted/70 p-0.5 sm:w-fit">
          {KINDS.map((option) => (
            <label
              key={option.value}
              className="flex h-8 flex-1 cursor-pointer items-center justify-center whitespace-nowrap rounded-[8px] px-3 text-sm text-muted-foreground transition-colors duration-[120ms] has-checked:bg-background has-checked:text-foreground has-checked:shadow-sm has-focus-visible:ring-2 has-focus-visible:ring-ring/60 sm:flex-none"
            >
              <input
                type="radio"
                name={`${id}-kind`}
                value={option.value}
                checked={kind === option.value}
                onChange={() => chooseKind(option.value)}
                className="sr-only"
              />
              {option.label}
            </label>
          ))}
        </div>
        {fields.map((field) => (
          <div key={field.name} className="flex flex-col gap-1">
            <label htmlFor={`${id}-${field.name}`} className="text-sm text-foreground/90">
              {kind === 'key' ? 'Value' : field.label}
            </label>
            <input
              id={`${id}-${field.name}`}
              name={field.secret ? 'password' : field.name}
              type={field.secret ? 'password' : 'text'}
              autoComplete={field.secret ? 'new-password' : 'off'}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              maxLength={8192}
              value={values[field.name] ?? ''}
              data-credential-field={field.name}
              onChange={(event) =>
                setValues((previous) => ({ ...previous, [field.name]: event.target.value }))
              }
              className={fieldClass}
            />
          </div>
        ))}
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-hosts`} className="text-sm text-foreground/90">
            Websites and servers it may be sent to
          </label>
          <input
            id={`${id}-hosts`}
            value={hosts}
            onChange={(event) => setHosts(event.target.value)}
            placeholder="api.github.com"
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            className={fieldClass}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-programs`} className="text-sm text-foreground/90">
            Programs that may use it
          </label>
          <input
            id={`${id}-programs`}
            value={programs}
            onChange={(event) => setPrograms(event.target.value)}
            placeholder="gh"
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            className={fieldClass}
          />
        </div>
      </div>
      <p className="-mt-2 text-xs text-muted-foreground">
        Anywhere else asks you first, even on a Full-access computer.
      </p>

      <SecretBotsField
        bots={vault.bots}
        botIds={botIds}
        allBots={allBots}
        onBotIds={setBotIds}
        onAllBots={setAllBots}
        noBots="You don’t own any bots yet. You can allow one later with Edit."
        unscoped="None yet: no bot can use it until you switch one on."
      />

      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <Lock aria-hidden className="mt-0.5 size-3 shrink-0" strokeWidth={1.75} />
        Goes straight to your encrypted vault. Bots you allow use it by name but never see it, and
        it isn’t added to any chat.
      </p>
      <InlineError message={action.error} className="px-0" />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button
          type="button"
          className={quietButton}
          onClick={() => {
            setValues({});
            onCancel();
          }}
        >
          Cancel
        </button>
        <button type="submit" className={primaryButton} disabled={!!action.pending || !complete}>
          {saving ? 'Saving…' : 'Save to vault'}
        </button>
      </div>
    </form>
  );
}
