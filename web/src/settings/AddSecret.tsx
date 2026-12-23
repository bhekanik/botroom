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
import { InlineError, focusOnMount } from '@/forms';
import type { useAction } from '@/forms';
import type { SecretAdd } from '../../../contracts/generated/api-types.generated.ts';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { FieldLegend, FieldSet } from '@/components/ui/field';
import { RadioGroup, RadioGroupOption } from '@/components/ui/radio-group';
import { Card } from '@/components/ui/card';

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
    <Card
      size="none"
      render={<form />}
      onSubmit={submit}
      aria-label="Add a secret"
      className="gap-4 p-4 animate-rise"
    >
      <h3 className="text-lg font-[550]">Add a secret</h3>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-label`}>Label</Label>
          <Input
            id={`${id}-label`}
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            maxLength={80}
            ref={focusOnMount}
            autoComplete="off"
            placeholder="GitHub token"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-name`}>Name bots use</Label>
          <Input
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
            className="font-mono text-sm"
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
        <Label htmlFor={`${id}-purpose`}>
          What it’s for <span className="font-normal text-muted-foreground">(optional)</span>
        </Label>
        <Input
          id={`${id}-purpose`}
          value={purpose}
          onChange={(event) => setPurpose(event.target.value)}
          maxLength={300}
          autoComplete="off"
          placeholder="Open pull requests on my repositories"
        />
      </div>

      <FieldSet className="gap-2.5">
        <FieldLegend variant="label">What to save</FieldLegend>
        <RadioGroup
          aria-label="What to save"
          value={kind}
          onValueChange={(next) => {
            const picked = KINDS.find((option) => option.value === next);
            if (picked) chooseKind(picked.value);
          }}
          className="flex gap-0 rounded-lg bg-muted/70 p-0.5 sm:w-fit"
        >
          {KINDS.map((option) => (
            <RadioGroupOption
              key={option.value}
              value={option.value}
              className="h-8 flex-1 rounded-md px-3 text-sm whitespace-nowrap text-muted-foreground transition-colors duration-[120ms] data-checked:bg-background data-checked:text-foreground data-checked:shadow-sm sm:flex-none"
            >
              {option.label}
            </RadioGroupOption>
          ))}
        </RadioGroup>
        {fields.map((field) => (
          <div key={field.name} className="flex flex-col gap-1">
            <Label htmlFor={`${id}-${field.name}`}>{kind === 'key' ? 'Value' : field.label}</Label>
            <Input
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
            />
          </div>
        ))}
      </FieldSet>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-hosts`}>Websites and servers it may be sent to</Label>
          <Input
            id={`${id}-hosts`}
            value={hosts}
            onChange={(event) => setHosts(event.target.value)}
            placeholder="api.github.com"
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-programs`}>Programs that may use it</Label>
          <Input
            id={`${id}-programs`}
            value={programs}
            onChange={(event) => setPrograms(event.target.value)}
            placeholder="gh"
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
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
        <Button
          variant="outline"
          onClick={() => {
            setValues({});
            onCancel();
          }}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={!!action.pending || !complete}>
          {saving ? 'Saving…' : 'Save to vault'}
        </Button>
      </div>
    </Card>
  );
}
