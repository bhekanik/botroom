import { ExternalLink } from 'lucide-react';
import { isConnectableApp } from './app-catalog-meta';
import type { App, Connection, Send } from './account-types';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';

function safeExternalUrl(value: string | undefined): string | null {
  if (!value) return null;
  const parsed = URL.parse(value);
  if (
    !parsed ||
    parsed.protocol !== 'https:' ||
    !parsed.hostname ||
    parsed.username ||
    parsed.password
  )
    return null;
  return parsed.href;
}

function ReconnectAction({
  app,
  connection: c,
  signingIn,
  available,
  busy,
  choosingGoogle,
  onReconnect,
}: {
  app: App;
  connection: Connection;
  signingIn: boolean;
  available: boolean;
  busy: boolean;
  choosingGoogle: boolean;
  onReconnect: () => void;
}) {
  if (signingIn || !isConnectableApp(app.id)) return null;
  const google = app.id === 'googlesuper';
  const readyAction = c.state === 'ready' && (google || app.permissions?.canReauthorize === true);
  if (c.state !== 'needs_reconnect' && !readyAction) return null;
  const label = c.state === 'ready' ? (google ? 'Manage access' : 'Reauthorize') : 'Reconnect';
  return (
    <Button
      variant={c.state === 'ready' && !google ? 'outline' : 'default'}
      disabled={busy || !available}
      aria-expanded={google ? choosingGoogle : undefined}
      onClick={onReconnect}
    >
      {label}
      <span className="sr-only"> {c.label}</span>
    </Button>
  );
}

function ManageProviderLink({
  app,
  connection: c,
  signingIn,
}: {
  app: App;
  connection: Connection;
  signingIn: boolean;
}) {
  if (c.state !== 'ready' || signingIn) return null;
  const manageUrl = safeExternalUrl(app.permissions?.manageUrl);
  if (!manageUrl) return null;
  return (
    <a
      href={manageUrl}
      target="_blank"
      rel="noopener noreferrer"
      className={buttonVariants({ variant: 'outline' })}
    >
      Manage on {app.name}
      <ExternalLink className="size-3.5 shrink-0" aria-hidden />
      <span className="sr-only"> (opens a new tab)</span>
    </a>
  );
}

export function AccountActions({
  app,
  connection: c,
  link,
  available,
  busy,
  send,
  choosingGoogle,
  onRemove,
  onReconnect,
}: {
  app: App;
  connection: Connection;
  link: string | null;
  available: boolean;
  busy: boolean;
  send: Send;
  choosingGoogle: boolean;
  onRemove: () => void;
  onReconnect: () => void;
}) {
  const signingIn = c.state === 'pending' || c.reconnecting;
  return (
    <div className="flex flex-wrap gap-2">
      <SignInActions
        connection={c}
        signingIn={signingIn}
        available={available}
        busy={busy}
        link={link}
        send={send}
      />
      <ReconnectAction
        app={app}
        connection={c}
        signingIn={signingIn}
        available={available}
        busy={busy}
        choosingGoogle={choosingGoogle}
        onReconnect={onReconnect}
      />
      <ManageProviderLink app={app} connection={c} signingIn={signingIn} />
      {c.state !== 'pending' && (
        <Button variant="destructive" disabled={busy} onClick={onRemove}>
          Remove<span className="sr-only"> {c.label}</span>
        </Button>
      )}
    </div>
  );
}

function SignInActions({
  connection: c,
  signingIn,
  available,
  busy,
  link,
  send,
}: {
  connection: Connection;
  signingIn: boolean;
  available: boolean;
  busy: boolean;
  link: string | null;
  send: Send;
}) {
  const target = { connectionId: c.id };
  return (
    <>
      {signingIn && (
        <Button
          variant={link ? 'outline' : 'default'}
          disabled={busy || !available}
          onClick={() => void send({ action: 'check' })}
        >
          I’ve signed in
        </Button>
      )}
      {c.reconnecting && (
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => void send({ action: 'cancel', ...target })}
        >
          Cancel sign-in
        </Button>
      )}
      {c.state === 'pending' && (
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => void send({ action: 'cancel', ...target })}
        >
          Cancel
        </Button>
      )}
    </>
  );
}
