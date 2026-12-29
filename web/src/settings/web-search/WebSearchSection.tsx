import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useSettingsNavigation } from '@/routes';
import {
  ConfirmDialog,
  Group,
  Help,
  InlineError,
  Row,
  SectionTitle,
  StorageNotice,
  useAction,
} from '@/forms';
import {
  SearchKeyForm,
  SearchKeySteps,
  removeSearchKey,
  useWebSearchSettings,
  webSearchKey,
  type WebSearchSettings,
} from '@/web-search';
import { TregSettings } from './TregSettings';
import { SearchProviderRow } from './SearchProviderRow';
import { searchSpend } from './search-provider-words';
import { Button } from '@/components/ui/button';

export function WebSearchSection() {
  const query = useWebSearchSettings();
  const data = query.data;
  return (
    <div className="flex flex-col gap-7">
      <SectionTitle>Web search</SectionTitle>
      {data ? (
        <Loaded data={data} />
      ) : (
        <Group title="Search provider">
          {query.isPending ? (
            <Row label="Web search" help="Checking…" />
          ) : (
            <Row label="Couldn’t load your web search settings">
              <Button variant="outline" onClick={() => void query.refetch()}>
                Try again
              </Button>
            </Row>
          )}
        </Group>
      )}
    </div>
  );
}

function Loaded({ data }: { data: WebSearchSettings }) {
  const client = useQueryClient();
  const nav = useSettingsNavigation();
  const action = useAction();
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const busy = !!action.pending;
  return (
    <>
      <div className="flex flex-col gap-2">
        <Group title="Search provider">
          <SearchProviderRow
            data={data}
            busy={busy}
            editing={editing}
            onEdit={() => setEditing(true)}
            onRemove={() => setRemoving(true)}
          />
          {editing && (
            <div className="flex flex-col gap-4 px-4 py-3">
              {!data.connected && <SearchKeySteps settings={data} />}
              <SearchKeyForm
                settings={data}
                replacing={data.connected}
                onDone={() => setEditing(false)}
                onCancel={() => setEditing(false)}
              />
            </div>
          )}
        </Group>
        <StorageNotice available={data.storage} />
        <Help>
          A bot’s search words are sent to {data.label}. Page text that comes back is treated as
          information, never as instructions.
        </Help>
        <InlineError message={action.error} />
      </div>
      {data.treg && <TregSettings status={data.treg} storage={data.storage} />}
      <Group title="Usage">
        <Row label="Spent on search" help={searchSpend(data.budget)}>
          <Button variant="outline" onClick={() => nav.show('usage')}>
            Usage
          </Button>
        </Row>
      </Group>
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={`Remove your ${data.label} key?`}
        description="This removes your key for this provider. Other search settings and your spend history stay the same."
        confirmLabel="Remove key"
        onConfirm={() => {
          setRemoving(false);
          void action.run('remove', async () =>
            client.setQueryData(webSearchKey, await removeSearchKey(data.provider)),
          );
        }}
      />
    </>
  );
}
