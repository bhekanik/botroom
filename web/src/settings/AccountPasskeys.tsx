import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { accessRequest, type Passkey } from '@/data';
import { ConfirmDialog, Group, InlineError } from '@/forms';
import { useAction } from '@/forms';
import { loadAuthClient } from '@/auth';
import { MissingPasskeyRow, PasskeyList } from './AccountPasskeyRows';
import { hostOf } from './account-passkey-words';
import { connectionQuery, passkeysKey, passkeysQuery } from './settings-queries';
import { Button } from '@/components/ui/button';

export function Passkeys() {
  const client = useQueryClient();
  const query = useQuery(passkeysQuery);
  const addresses = useQuery(connectionQuery);
  const action = useAction();
  const [removing, setRemoving] = useState<Passkey | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const supported = typeof window !== 'undefined' && 'PublicKeyCredential' in window;

  const add = () =>
    action.run('add', async () => {
      setMessage(null);
      const { authClient } = await loadAuthClient();
      const result = await authClient.passkey.addPasskey({
        name: navigator.platform || 'My passkey',
      });
      if (result?.error) throw new Error(result.error.message || 'The passkey wasn’t added.');
      await client.invalidateQueries({ queryKey: passkeysKey });
      setMessage('Passkey added. Next time, choose “Sign in with a passkey”.');
    });
  const remove = (key: Passkey) =>
    action.run(`remove:${key.id}`, async () => {
      await accessRequest('/api/auth/passkey/delete-passkey', { id: key.id });
      await client.invalidateQueries({ queryKey: passkeysKey });
    });

  const keys = query.data ?? [];
  const here = typeof window === 'undefined' ? '' : window.location.origin;
  const several = (addresses.data?.origins.length ?? 0) > 1;
  const missingHere = several && keys.length > 0 && !keys.some((key) => key.origin === here);
  return (
    <div className="flex flex-col gap-2">
      <Group
        title="Passkeys"
        action={
          supported && (
            <Button
              variant="ghost"
              size="sm"
              disabled={!!action.pending}
              onClick={() => void add()}
            >
              Add passkey
            </Button>
          )
        }
      >
        <PasskeyList
          loading={query.isPending}
          error={query.error}
          onRetry={() => void query.refetch()}
          keys={keys}
          several={several}
          busy={!!action.pending}
          onRemove={setRemoving}
        />
        {missingHere && !query.isPending && !query.error && (
          <MissingPasskeyRow
            host={hostOf(here)}
            disabled={!!action.pending || !supported}
            onAdd={() => void add()}
          />
        )}
      </Group>
      <InlineError message={action.error} />
      {message && (
        <p role="status" className="px-1 text-sm text-muted-foreground">
          {message}
        </p>
      )}
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        title={`Remove ${removing?.name || 'this passkey'}?`}
        description="You won’t be able to sign in with it any more. Your password and other passkeys still work."
        cancelLabel="Keep passkey"
        confirmLabel="Remove passkey"
        onConfirm={() => {
          const key = removing;
          setRemoving(null);
          if (key) void remove(key);
        }}
      />
    </div>
  );
}
