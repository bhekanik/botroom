import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { revokeSession } from '@/data';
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
import { Group, InlineError, Row, destructiveButton, quietButton, useAction } from '@/forms';
import {
  ALREADY_SIGNED_OUT,
  DEVICES_HELP,
  SIGN_OUT_BODY,
  deviceHelp,
  orderDevices,
  signOutTitle,
  type SignedInDevice,
} from './devices-data';
import { devicesKey, devicesQuery } from './settings-queries';

export function Devices() {
  const client = useQueryClient();
  const query = useQuery(devicesQuery);
  const action = useAction();
  const [leaving, setLeaving] = useState<SignedInDevice | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const signOut = (device: SignedInDevice) =>
    action.run(`sign-out:${device.id}`, async () => {
      setMessage(null);
      const { revoked } = await revokeSession(device.id);
      await client.invalidateQueries({ queryKey: devicesKey });
      if (!revoked) setMessage(ALREADY_SIGNED_OUT);
    });

  const devices = orderDevices(query.data ?? []);
  const now = Date.now();
  return (
    <div className="flex flex-col gap-2">
      <Group title="Devices">
        {query.isPending ? (
          <Row label="Loading devices…" />
        ) : query.error ? (
          <Row label="Couldn’t load your devices" help={query.error.message}>
            <button type="button" className={quietButton} onClick={() => void query.refetch()}>
              Try again
            </button>
          </Row>
        ) : (
          devices.map((device) => (
            <Row key={device.id} label={device.label} help={deviceHelp(device, now)}>
              {!device.current && (
                <button
                  type="button"
                  className={destructiveButton}
                  disabled={!!action.pending}
                  aria-label={`Sign out ${device.label}`}
                  onClick={() => setLeaving(device)}
                >
                  {action.pending === `sign-out:${device.id}` ? 'Signing out…' : 'Sign out'}
                </button>
              )}
            </Row>
          ))
        )}
      </Group>
      <p className="px-1 text-sm text-muted-foreground">{DEVICES_HELP}</p>
      <InlineError message={action.error} />
      {message && (
        <p role="status" className="px-1 text-sm text-muted-foreground">
          {message}
        </p>
      )}
      <AlertDialog
        open={!!leaving}
        onOpenChange={(open) => {
          if (!open) setLeaving(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{signOutTitle(leaving?.label ?? 'this device')}</AlertDialogTitle>
            <AlertDialogDescription>{SIGN_OUT_BODY}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep signed in</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                const device = leaving;
                setLeaving(null);
                if (device) void signOut(device);
              }}
            >
              Sign out
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
