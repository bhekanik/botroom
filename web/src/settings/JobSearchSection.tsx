import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FIRECRAWL_SECRET, deleteSecret, readVault, settingsState } from '@/data';
import { useWorkspace } from '@/workspace-context';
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
import { JobSearchKeyForm } from './JobSearchKeyForm';
import { JobSearchKeyStatus } from './JobSearchKeyStatus';
import { FIRECRAWL_HOST } from './job-search-data';
import { jobSearchTool } from './tool-status';
import { vaultKey, type Vault } from './secrets-data';
import { Button } from '@/components/ui/button';

export function JobSearchSection() {
  const { refresh, state } = useWorkspace();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: vaultKey,
    queryFn: ({ signal }) => readVault(signal),
    retry: false,
  });
  const action = useAction();
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const tool = jobSearchTool(settingsState(state).outsideTools);
  const data = query.data;
  const secret = data?.secrets.find((row) => row.name === FIRECRAWL_SECRET);
  const busy = !!action.pending;
  const apply = async (change: Promise<Vault>) => {
    try {
      client.setQueryData(vaultKey, await change);
    } catch (error) {
      void query.refetch();
      throw error;
    }
    await refresh();
  };
  return (
    <div className="flex flex-col gap-7">
      <SectionTitle>Job search</SectionTitle>
      <div className="flex flex-col gap-2">
        <Group title="Firecrawl key">
          {!data ? (
            <VaultRead
              pending={query.isPending}
              error={query.error?.message}
              onRetry={() => void query.refetch()}
            />
          ) : (
            <>
              <JobSearchKeyStatus
                secret={secret}
                tool={tool}
                available={data.available}
                busy={busy}
                editing={editing}
                onEdit={() => setEditing(true)}
                onRemove={() => setRemoving(true)}
              />
              {editing && (
                <JobSearchKeyForm
                  replacing={!!secret}
                  secretField={secret?.fields[0]?.name ?? 'value'}
                  action={action}
                  apply={apply}
                  onDone={() => setEditing(false)}
                />
              )}
            </>
          )}
        </Group>
        <StorageNotice available={data?.available ?? true} />
        <InlineError message={action.error} />
        <Help>
          Job search looks up open roles, hiring contacts and public context on Firecrawl
          Alexandria. The key goes only to {FIRECRAWL_HOST}, and bots use it without seeing it.
        </Help>
      </div>
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title="Remove your Firecrawl key?"
        description="Job search stops working for you until you add a key again."
        confirmLabel="Remove key"
        onConfirm={() => {
          setRemoving(false);
          void action.run('remove', () => apply(deleteSecret(FIRECRAWL_SECRET)));
        }}
      />
    </div>
  );
}

function VaultRead({
  pending,
  error,
  onRetry,
}: {
  pending: boolean;
  error: string | undefined;
  onRetry: () => void;
}) {
  if (pending) return <Row label="Firecrawl key" help="Checking…" />;
  return (
    <Row label="Couldn’t load your key" help={error}>
      <Button variant="outline" onClick={onRetry}>
        Try again
      </Button>
    </Row>
  );
}
