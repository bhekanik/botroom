import { isConnectableApp } from './app-catalog-meta';
import { googleServiceOptions } from './google-services';
import type { App, Connection } from './account-types';

const accessLabels = {
  gmail_read: 'Read Gmail',
  gmail_send: 'Send Gmail',
  gmail_modify: 'Organise Gmail',
  calendar_read: 'Read Calendar',
  calendar_write: 'Create Calendar events',
  drive_search: 'Search Drive',
  docs_read: 'Read Docs',
  docs_write: 'Create Docs',
  sheets_read: 'Read Sheets',
  sheets_write: 'Update Sheets',
} satisfies Record<NonNullable<Connection['access']>[number], string>;
const signInTime = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
});

export function AccountDetails({
  app,
  connection: c,
  hasLink = true,
}: {
  app: App;
  connection: Connection;
  hasLink?: boolean;
}) {
  const google = app.id === 'googlesuper';
  const newGoogleSignIn = google && c.state === 'pending';
  const name = newGoogleSignIn
    ? 'Google sign-in pending'
    : c.state === 'pending'
      ? `New ${app.name} account`
      : c.label;
  return (
    <div>
      <h4 className="break-all font-medium">{name}</h4>
      {c.state !== 'pending' && !c.identity && (
        <p className="text-sm text-muted-foreground">
          {app.name} doesn’t share the account’s address.
        </p>
      )}
      <PendingSignIn connection={c} />
      <p className="mt-1 text-sm text-muted-foreground">{connectionState(app, c, hasLink)}</p>
      {c.state === 'ready' && c.access && (
        <p className="mt-1 text-sm text-muted-foreground">
          {c.access.length
            ? `Access: ${c.access.map((permission) => accessLabels[permission]).join(', ')}`
            : 'No permissions granted'}
        </p>
      )}
      {c.state === 'ready' && app.permissions && (
        <>
          <p className="mt-1 text-sm text-muted-foreground">{app.permissions.capabilities}</p>
          <p className="mt-1 text-xs text-muted-foreground">{app.permissions.note}</p>
        </>
      )}
    </div>
  );
}

function connectionState(app: App, c: Connection, hasLink: boolean): string {
  const google = app.id === 'googlesuper';
  if (google && c.state === 'pending')
    return hasLink
      ? 'Your email address will appear here after you finish signing in with Google.'
      : 'Finish signing in with Google in the tab you opened, or restart sign-in if you closed it.';
  if (c.reconnecting)
    return hasLink
      ? 'Finish signing in again in the other tab.'
      : 'Finish signing in in the tab you opened, or restart sign-in if you closed it.';
  if (c.state === 'pending')
    return hasLink
      ? 'Finish signing in in the other tab.'
      : 'Finish signing in in the tab you opened, or restart sign-in if you closed it.';
  if (c.state === 'ready') return 'Connected';
  if (c.state === 'needs_reconnect')
    return isConnectableApp(app.id)
      ? 'Sign in again so your bots can use it.'
      : 'Use Connect Google to sign in again.';
  if (c.state === 'superseded')
    return 'Replaced by a Google connection. Your bots no longer use this sign-in.';
  return 'Removal did not finish. Bots can no longer use it.';
}

function PendingSignIn({ connection: c }: { connection: Connection }) {
  if (!c.pendingSignIn) return null;
  const startedAt = new Date(c.pendingSignIn.startedAt);
  const selectedServices = new Set(c.pendingSignIn.services);
  const services = googleServiceOptions
    .filter((option) => selectedServices.has(option.id))
    .map((option) => option.label)
    .join(', ');
  return (
    <p className="mt-1 text-sm text-muted-foreground">
      {services && <>Requested {services} · </>}Started{' '}
      <time dateTime={startedAt.toISOString()}>{signInTime.format(startedAt)}</time>
    </p>
  );
}
