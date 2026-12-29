import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { setSearchKey } from '@/data';
import { ConfirmDialog, Group, InlineError, Row, useAction } from '@/forms';
import { Switch } from '@/components/ui/switch';
import { SearchKeyForm, removeSearchKey, webSearchKey, type WebSearchSettings } from '@/web-search';
import { KeyRowActions } from '../KeyRowActions';

const provider = { provider: 'treg', label: 'Treg' };

export function TregSettings({
  status,
  storage,
}: {
  status: NonNullable<WebSearchSettings['treg']>;
  storage: boolean;
}) {
  const client = useQueryClient();
  const action = useAction();
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const busy = !!action.pending;
  return (
    <Group title="Social posts and product reviews">
      <Row
        label="Use Treg"
        labelFor="treg-enabled"
        help="Treg and its providers receive search terms for X and Reddit, or product IDs for Amazon and G2. Botroom only uses free calls."
      >
        <Switch
          id="treg-enabled"
          checked={status.enabled}
          disabled={busy || editing || (!status.enabled && !status.readable)}
          onCheckedChange={(enabled) =>
            void action.run('toggle', async () =>
              client.setQueryData(webSearchKey, await setSearchKey({ provider: 'treg', enabled })),
            )
          }
        />
      </Row>
      <Row
        label="Treg API key"
        help={
          status.connected ? (
            status.readable ? (
              `Key ending ${status.last4}.`
            ) : (
              'Replace the unreadable key.'
            )
          ) : (
            <>
              <a href="https://treg.to/free" target="_blank" rel="noreferrer" className="underline">
                Get a free Treg key
              </a>{' '}
              and save it here to turn on Treg.
            </>
          )
        }
      >
        {!editing && (
          <KeyRowActions
            saved={status.connected}
            busy={busy}
            canAdd={storage}
            addLabel="Add key"
            onEdit={() => setEditing(true)}
            onRemove={() => setRemoving(true)}
          />
        )}
      </Row>
      {editing && (
        <div className="px-4 py-3">
          <SearchKeyForm
            settings={provider}
            replacing={status.connected}
            onDone={() => setEditing(false)}
            onCancel={() => setEditing(false)}
          />
        </div>
      )}
      <InlineError message={action.error} />
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title="Remove your Treg key?"
        description="This turns off Treg and removes the key from Botroom."
        confirmLabel="Remove key"
        onConfirm={() => {
          setRemoving(false);
          void action.run('remove', async () =>
            client.setQueryData(webSearchKey, await removeSearchKey('treg')),
          );
        }}
      />
    </Group>
  );
}
