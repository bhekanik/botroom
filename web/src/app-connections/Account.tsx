import { useState } from 'react';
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
import { primaryButton } from '@/forms';
import { AccountActions } from './AccountActions';
import { AccountDetails } from './AccountDetails';
import { GoogleServicePicker } from './GoogleServicePicker';
import { isConnectableApp } from './app-catalog-meta';
import type { App, Connection, Send } from './account-types';

export function Account({
  app,
  connection: c,
  link,
  available,
  busy,
  send,
}: {
  app: App;
  connection: Connection;
  link: string | null;
  available: boolean;
  busy: boolean;
  send: Send;
}) {
  const [removing, setRemoving] = useState(false);
  const [choosingGoogle, setChoosingGoogle] = useState(false);
  const google = app.id === 'googlesuper';
  const connectable = isConnectableApp(app.id);
  const target = { connectionId: c.id };
  const signingIn = c.state === 'pending' || c.reconnecting;
  return (
    <div className="flex flex-col gap-3 p-4">
      <AccountDetails app={app} connection={c} hasLink={!!link} />
      {signingIn && link && (
        <a
          href={link}
          target="_blank"
          rel="noopener noreferrer"
          className={`${primaryButton} inline-flex items-center gap-1.5 self-start whitespace-nowrap`}
        >
          Continue to sign-in <ExternalLink className="size-3.5 shrink-0" aria-hidden />
          <span className="sr-only"> (opens a new tab)</span>
        </a>
      )}
      {signingIn && !link && connectable && (
        <button
          type="button"
          disabled={busy || !available}
          onClick={() => {
            if (google) setChoosingGoogle((current) => !current);
            else void send({ action: 'reconnect', ...target }, true);
          }}
          className={`${primaryButton} self-start whitespace-nowrap`}
        >
          Restart sign-in
        </button>
      )}
      <AccountActions
        app={app}
        connection={c}
        link={link}
        available={available}
        busy={busy}
        send={send}
        choosingGoogle={choosingGoogle}
        onRemove={() => setRemoving(true)}
        onReconnect={() => {
          if (google) setChoosingGoogle((current) => !current);
          else void send({ action: 'reconnect', ...target }, true);
        }}
      />
      {google && choosingGoogle && (
        <GoogleServicePicker
          access={c.access}
          busy={busy}
          onCancel={() => setChoosingGoogle(false)}
          onContinue={async (services) => {
            if (await send({ action: 'reconnect', ...target, services }, true))
              setChoosingGoogle(false);
          }}
        />
      )}
      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {c.label}?</AlertDialogTitle>
            <AlertDialogDescription>
              Your bots stop using this {app.name} account straight away, and its sign-in is deleted
              from the connection service. Your other accounts stay connected. Nothing in the
              account itself is deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep connected</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setRemoving(false);
                void send({ action: 'remove', ...target });
              }}
            >
              Remove account
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
