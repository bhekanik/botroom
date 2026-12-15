import { useId, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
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
import { cn } from '@/lib';
import {
  Group,
  Help,
  InlineError,
  Row,
  SectionTitle,
  StatusDot,
  destructiveButton,
  fieldClass,
  focusOnMount,
  primaryButton,
  quietButton,
} from '@/forms';
import { StorageNotice, useAction } from '@/forms';
import {
  connectHomeAssistant,
  homeAssistantKey,
  httpsLink,
  removeHomeAssistant,
  tokenPage,
  useHomeAssistantSettings,
  type HomeAssistantSettings,
} from './home-assistant-api';

export function HomeAssistantSection() {
  const query = useHomeAssistantSettings();
  const data = query.data;
  return (
    <div className="flex flex-col gap-7">
      <SectionTitle>Home Assistant</SectionTitle>
      {data ? (
        <Loaded data={data} />
      ) : (
        <Group title="Your Home Assistant">
          {query.isPending ? (
            <Row label="Home Assistant" help="Checking…" />
          ) : (
            <Row label="Couldn’t load your Home Assistant settings">
              <button type="button" className={quietButton} onClick={() => void query.refetch()}>
                Try again
              </button>
            </Row>
          )}
        </Group>
      )}
    </div>
  );
}

function Loaded({ data }: { data: HomeAssistantSettings }) {
  const client = useQueryClient();
  const action = useAction();
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const busy = !!action.pending;
  const status = !data.connected
    ? 'Not set up. Bots can’t see or control your devices until you add it.'
    : data.readable === false
      ? 'Your saved token can’t be read. Remove it and add it again.'
      : `Token ending ${data.last4 ?? '····'}. Only your requests use it.`;
  return (
    <>
      <div className="flex flex-col gap-2">
        <Group title="Your Home Assistant">
          <Row
            label={
              <span className="flex items-center gap-2">
                <StatusDot
                  tone={!data.connected ? 'off' : data.readable === false ? 'attention' : 'online'}
                />
                {data.host ?? 'Home Assistant'}
              </span>
            }
            help={status}
          >
            {!editing &&
              (data.connected ? (
                <>
                  <button
                    type="button"
                    className={quietButton}
                    disabled={busy}
                    onClick={() => setEditing(true)}
                  >
                    Replace
                  </button>
                  <button
                    type="button"
                    className={destructiveButton}
                    disabled={busy}
                    onClick={() => setRemoving(true)}
                  >
                    Remove
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className={primaryButton}
                  disabled={busy || !data.storage}
                  onClick={() => setEditing(true)}
                >
                  Add
                </button>
              ))}
          </Row>
          {editing && (
            <div className="px-4 py-3">
              <ConnectForm
                settings={data}
                onDone={() => setEditing(false)}
                onCancel={() => setEditing(false)}
              />
            </div>
          )}
        </Group>
        <StorageNotice available={data.storage} what="the token" />
        <Help>
          Changing a device asks you first. You can allow that one change, or grant one kind of
          device, such as lights, for 30 or 90 days. Locks, alarms, garage doors and scripts ask
          every time.
        </Help>
        <InlineError message={action.error} />
      </div>
      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove your Home Assistant?</AlertDialogTitle>
            <AlertDialogDescription>
              Your bots stop seeing and controlling your devices until you add it again. You can
              also delete the token in Home Assistant.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setRemoving(false);
                void action.run('remove', async () =>
                  client.setQueryData(homeAssistantKey, await removeHomeAssistant()),
                );
              }}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export function ConnectForm({
  settings,
  onDone,
  onCancel,
}: {
  settings: HomeAssistantSettings;
  onDone: () => void;
  onCancel?: () => void;
}) {
  const client = useQueryClient();
  const action = useAction();
  const [address, setAddress] = useState(settings.url ?? '');
  const [token, setToken] = useState('');
  const ids = { address: useId(), token: useId() };
  const ownPage = tokenPage(address);
  const docs = httpsLink(settings.setup.docsUrl);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void action
      .run('connect', async () =>
        client.setQueryData(homeAssistantKey, await connectHomeAssistant(address, token)),
      )
      .then((saved) => {
        if (!saved) return;
        setToken('');
        onDone();
      });
  };
  const link =
    'inline-flex h-8 w-fit items-center gap-1.5 rounded-[8px] border border-border px-3 text-sm font-medium text-foreground transition-colors duration-[120ms] hover:bg-accent';
  return (
    <form onSubmit={submit} className="flex flex-col gap-4" data-home-assistant-form>
      <div className="flex flex-col gap-2">
        <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm leading-[22px] text-foreground/90">
          {settings.setup.steps.map((step) => (
            <li key={step} className="pl-1">
              {step}
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap gap-2">
          {ownPage && (
            <a href={ownPage} target="_blank" rel="noopener noreferrer" className={link}>
              Open your token page
              <ExternalLink aria-hidden className="size-3.5" strokeWidth={1.75} />
            </a>
          )}
          {docs && (
            <a href={docs} target="_blank" rel="noopener noreferrer" className={link}>
              Home Assistant’s guide
              <ExternalLink aria-hidden className="size-3.5" strokeWidth={1.75} />
            </a>
          )}
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={ids.address} className="text-sm text-muted-foreground">
          Home Assistant address
        </label>
        <input
          id={ids.address}
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          maxLength={300}
          placeholder="https://home.example.com"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          className={fieldClass}
          ref={focusOnMount}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={ids.token} className="text-sm text-muted-foreground">
          {settings.connected ? 'New long-lived access token' : 'Long-lived access token'}
        </label>
        <input
          id={ids.token}
          type="password"
          autoComplete="off"
          spellCheck={false}
          maxLength={4096}
          value={token}
          onChange={(event) => setToken(event.target.value)}
          className={fieldClass}
        />
      </div>
      <div className="flex gap-2">
        <button
          type="submit"
          className={cn(primaryButton, 'h-9')}
          disabled={!!action.pending || !address.trim() || !token.trim()}
        >
          {action.pending === 'connect' ? 'Checking…' : 'Check and save'}
        </button>
        {onCancel && (
          <button
            type="button"
            className={cn(quietButton, 'h-9')}
            disabled={action.pending === 'connect'}
            onClick={() => {
              setToken('');
              onCancel();
            }}
          >
            Cancel
          </button>
        )}
      </div>
      <InlineError message={action.error} className="px-0" />
      <p className="text-sm text-muted-foreground">
        Botroom checks them with your Home Assistant, then stores the token encrypted. Only your
        requests use it, no bot ever sees it, and you’ll only see its last four characters.
      </p>
    </form>
  );
}
