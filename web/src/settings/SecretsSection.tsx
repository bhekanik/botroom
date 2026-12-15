import { useId, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Plus } from 'lucide-react';
import {
  FIRECRAWL_SECRET,
  shortTime,
  addSecret,
  deleteSecret,
  readVault,
  replaceSecret,
  updateSecret,
} from '@/data';
import { useWorkspace } from '@/workspace-context';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  hostsAndCommands,
  splitList,
  splitPrograms,
  vaultKey,
  type SecretRow,
  type Vault,
} from './secrets-data';
import {
  Group,
  Help,
  InlineError,
  Row,
  SectionTitle,
  StatusDot,
  destructiveButton,
  fieldClass,
  groupAction,
  primaryButton,
  quietButton,
} from '@/forms';
import { StarlingAccess } from './StarlingAccess';
import { AddSecretForm } from './AddSecret';
import { SecretBotsField } from './SecretBots';
import { StorageNotice, useAction } from '@/forms';

type Apply = (change: Promise<Vault>) => Promise<void>;
type Action = ReturnType<typeof useAction>;

export function SecretsSection() {
  const { refresh, state } = useWorkspace();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: vaultKey,
    queryFn: ({ signal }) => readVault(signal),
    retry: false,
  });
  const action = useAction();
  const [adding, setAdding] = useState(false);
  const apply: Apply = async (change) => {
    try {
      client.setQueryData(vaultKey, await change);
    } catch (error) {
      void query.refetch();
      throw error;
    }
    await refresh();
  };
  const data = query.data && {
    ...query.data,
    secrets: query.data.secrets.filter((secret) => secret.name !== FIRECRAWL_SECRET),
  };
  return (
    <div className="flex flex-col gap-7">
      <SectionTitle>Keys and passwords</SectionTitle>
      {!data ? (
        <Group title="Secrets">
          {query.isPending ? (
            <Row label="Secrets" help="Loading…" />
          ) : (
            <Row label="Couldn’t load your secrets" help={query.error?.message}>
              <button type="button" className={quietButton} onClick={() => void query.refetch()}>
                Try again
              </button>
            </Row>
          )}
        </Group>
      ) : (
        <>
          <section aria-label="Your secrets" className="flex flex-col gap-2">
            <div className="flex min-h-7 items-center justify-between gap-3 px-1">
              <h3 className="text-sm font-medium text-muted-foreground">Your secrets</h3>
              <button
                type="button"
                className={groupAction}
                disabled={adding || !data.available}
                onClick={() => {
                  action.setError(null);
                  setAdding(true);
                }}
              >
                <Plus aria-hidden className="size-3.5" strokeWidth={1.75} />
                Add secret
              </button>
            </div>
            {!adding && <StarlingAccess vault={data} action={action} apply={apply} />}
            {adding && (
              <AddSecretForm
                vault={data}
                action={action}
                add={(body) => apply(addSecret(body))}
                onCancel={() => setAdding(false)}
                onSaved={(name) => {
                  setAdding(false);
                  requestAnimationFrame(() =>
                    document
                      .querySelector<HTMLElement>(`[data-secret="${CSS.escape(name)}"]`)
                      ?.focus(),
                  );
                }}
              />
            )}
            {(data.secrets.length > 0 || !adding) && (
              <Group>
                {data.secrets.length === 0 && (
                  <div className="flex flex-col items-center gap-2 px-6 py-8 text-center">
                    <KeyRound
                      aria-hidden
                      className="size-6 text-muted-foreground"
                      strokeWidth={1.5}
                    />
                    <p className="text-base">No secrets yet</p>
                    <p className="max-w-sm text-sm text-muted-foreground">
                      Add a password or key here, or a bot asks in the chat when it needs one.
                      Either way it’s saved encrypted, and bots can use a secret but never see it.
                    </p>
                  </div>
                )}
                {data.secrets.map((secret) => (
                  <SecretItem
                    key={secret.name}
                    secret={secret}
                    vault={data}
                    action={action}
                    apply={apply}
                    zone={state.settings.timezone}
                  />
                ))}
              </Group>
            )}
          </section>
          <StorageNotice available={data.available} what="secrets" />
          <InlineError
            message={(adding ? null : action.error) ?? (query.error ? query.error.message : null)}
          />
        </>
      )}
    </div>
  );
}

function SecretItem({
  secret,
  vault,
  action,
  apply,
  zone,
}: {
  secret: SecretRow;
  vault: Vault;
  action: Action;
  apply: Apply;
  zone: string | null;
}) {
  const [mode, setMode] = useState<'replace' | 'edit' | null>(null);
  const [deleting, setDeleting] = useState(false);
  const busy = !!action.pending;
  const names = secret.allBots
    ? 'All your bots, including new ones'
    : secret.botNames.length
      ? secret.botNames.join(', ')
      : 'No bots';
  const last = secret.lastUsed ? `Last used ${shortTime(secret.lastUsed, zone)}` : 'Never used';
  return (
    <div
      role="group"
      aria-label={secret.label}
      data-secret={secret.name}
      tabIndex={-1}
      className="outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset"
    >
      <Row
        label={
          <span className="flex items-center gap-2">
            <StatusDot tone={secret.readable ? 'online' : 'attention'} />
            {secret.label}
          </span>
        }
        help={
          <>
            <span className="font-mono text-xs">{secret.name}</span> · {names} · {last}
            {!secret.readable && ' · Can’t be read, replace it'}
          </>
        }
      >
        {secret.use.serverConnector === 'starling_read' ? (
          <button
            type="button"
            className={quietButton}
            disabled={busy}
            onClick={() => setDeleting(true)}
          >
            Revoke access
          </button>
        ) : (
          <>
            <button
              type="button"
              className={quietButton}
              disabled={busy}
              onClick={() => setMode(mode === 'replace' ? null : 'replace')}
            >
              Replace
            </button>
            <button
              type="button"
              className={quietButton}
              disabled={busy}
              onClick={() => setMode(mode === 'edit' ? null : 'edit')}
            >
              Edit
            </button>
          </>
        )}
      </Row>
      {mode === 'replace' && (
        <ReplaceForm secret={secret} action={action} apply={apply} onDone={() => setMode(null)} />
      )}
      {mode === 'edit' && (
        <EditForm
          secret={secret}
          vault={vault}
          action={action}
          apply={apply}
          onDelete={() => setDeleting(true)}
          onDone={() => setMode(null)}
        />
      )}
      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {secret.label}?</AlertDialogTitle>
            <AlertDialogDescription>
              Bots that use it stop working with it until you add it again. The value is removed
              from the vault. The activity record stays.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setDeleting(false);
                setMode(null);
                void action.run('delete', () => apply(deleteSecret(secret.name)));
              }}
            >
              Delete secret
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function ReplaceForm({
  secret,
  action,
  apply,
  onDone,
}: {
  secret: SecretRow;
  action: Action;
  apply: Apply;
  onDone: () => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const id = useId();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const sent = { ...values };
    setValues({});
    void action
      .run('replace', () => apply(replaceSecret(secret.name, { values: sent })))
      .then((saved) => {
        if (saved) onDone();
      });
  };
  const complete = secret.fields.every((field) => (values[field.name] ?? '').length > 0);
  return (
    <form onSubmit={submit} className="flex flex-col gap-3 px-4 py-3">
      {secret.fields.map((field, index) => (
        <div key={field.name} className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-${field.name}`} className="text-sm text-muted-foreground">
            New {field.label.toLowerCase()}
          </label>
          <input
            id={`${id}-${field.name}`}
            name={field.secret ? 'password' : field.name}
            type={field.secret ? 'password' : 'text'}
            autoComplete={field.secret ? 'new-password' : 'off'}
            spellCheck={false}
            maxLength={8192}
            autoFocus={index === 0}
            value={values[field.name] ?? ''}
            onChange={(event) =>
              setValues((previous) => ({ ...previous, [field.name]: event.target.value }))
            }
            className={fieldClass}
          />
        </div>
      ))}
      <div className="flex justify-end gap-2">
        <button type="button" className={quietButton} onClick={onDone}>
          Cancel
        </button>
        <button type="submit" className={primaryButton} disabled={!!action.pending || !complete}>
          {action.pending === 'replace' ? 'Saving…' : 'Replace value'}
        </button>
      </div>
    </form>
  );
}

function EditForm({
  secret,
  vault,
  action,
  apply,
  onDelete,
  onDone,
}: {
  secret: SecretRow;
  vault: Vault;
  action: Action;
  apply: Apply;
  onDelete: () => void;
  onDone: () => void;
}) {
  const [botIds, setBotIds] = useState(() => secret.botIds);
  const [allBots, setAllBots] = useState(() => secret.allBots);
  const [hosts, setHosts] = useState(() => secret.use.hosts.join(', '));
  const [commands, setCommands] = useState(() => secret.use.commands.join(', '));
  const id = useId();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void action
      .run('update', () =>
        apply(
          updateSecret(secret.name, {
            botIds,
            allBots,
            use: { hosts: splitList(hosts), commands: splitPrograms(commands) },
          }),
        ),
      )
      .then((saved) => {
        if (saved) onDone();
      });
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4 px-4 py-3">
      <SecretBotsField
        bots={vault.bots}
        botIds={botIds}
        allBots={allBots}
        onBotIds={setBotIds}
        onAllBots={setAllBots}
        noBots="You don’t own any bots yet."
        legendClassName="text-muted-foreground"
      />
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-hosts`} className="text-sm text-muted-foreground">
          Websites and servers it may be sent to
        </label>
        <input
          id={`${id}-hosts`}
          value={hosts}
          onChange={(event) => setHosts(event.target.value)}
          placeholder="imap.gmail.com, api.github.com"
          spellCheck={false}
          autoComplete="off"
          className={fieldClass}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-commands`} className="text-sm text-muted-foreground">
          Programs that may use it
        </label>
        <input
          id={`${id}-commands`}
          value={commands}
          onChange={(event) => setCommands(event.target.value)}
          placeholder="gh, curl"
          spellCheck={false}
          autoComplete="off"
          className={fieldClass}
        />
      </div>
      <Help className="px-0">
        Now: {hostsAndCommands(secret.use)}. A command that sends it anywhere else waits for your
        approval, even on a Full-access computer.
      </Help>
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          className={destructiveButton}
          disabled={!!action.pending}
          onClick={onDelete}
        >
          Delete
        </button>
        <div className="flex gap-2">
          <button type="button" className={quietButton} onClick={onDone}>
            Cancel
          </button>
          <button type="submit" className={primaryButton} disabled={!!action.pending}>
            {action.pending === 'update' ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </form>
  );
}
