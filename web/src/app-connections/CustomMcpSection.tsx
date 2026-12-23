import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, RefreshCw } from 'lucide-react';
import type { McpServerChange } from '../../../contracts/generated/api-types.generated.ts';
import { ConfirmDialog, Group, InlineError, useAction } from '@/forms';
import { CustomMcpForm } from './CustomMcpForm';
import { changeMcpServer, mcpServersKey, useMcpServers } from './mcp-api';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

function ServerStatus({
  query,
  empty,
  filtered,
}: {
  query: ReturnType<typeof useMcpServers>;
  empty: boolean;
  filtered: boolean;
}) {
  return (
    <>
      {query.isPending && (
        <p role="status" className="p-4 text-sm">
          Loading servers…
        </p>
      )}
      {query.isError && (
        <div className="flex items-center justify-between gap-2 p-4">
          <InlineError message="Couldn’t load custom MCP servers." />
          <Button
            variant="outline"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            Try again
          </Button>
        </div>
      )}
      {empty && query.isSuccess && filtered && (
        <p role="status" className="p-4 text-sm">
          No matching custom MCP servers
        </p>
      )}
      {empty && query.isSuccess && !filtered && (
        <p className="p-4 text-sm text-muted-foreground">
          Connect any remote HTTPS MCP server or register a local stdio MCP command. Secret HTTP
          headers are encrypted in your vault, and mutating calls require your approval.
        </p>
      )}
    </>
  );
}

export function CustomMcpSection({ search }: { search: string }) {
  const query = useMcpServers();
  const client = useQueryClient();
  const action = useAction();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);
  const [notice, setNotice] = useState('');

  const busy = !!action.pending || !query.isSuccess || query.isFetching;
  const run = async (commandBody: McpServerChange) => {
    setNotice('');
    return action.run(commandBody.action, async () => {
      const receipt = await changeMcpServer(commandBody);
      client.setQueryData(mcpServersKey, receipt.view);
      if (receipt.notice) setNotice(receipt.notice);
    });
  };

  const needle = search.trim().toLowerCase();
  const servers = (query.data?.servers ?? []).filter((server) => {
    if (!needle) return true;
    return (
      server.name.toLowerCase().includes(needle) ||
      (server.url?.toLowerCase().includes(needle) ?? false) ||
      (server.command?.toLowerCase().includes(needle) ?? false) ||
      'mcp custom connector server'.includes(needle)
    );
  });

  return (
    <Group
      title="Custom MCP servers"
      action={
        <Button
          variant={adding ? 'outline' : 'default'}
          disabled={busy}
          onClick={() => setAdding((current) => !current)}
        >
          <span className="inline-flex items-center gap-1">
            <Plus aria-hidden className="size-3.5" strokeWidth={2} />
            <span>{adding ? 'Close' : 'Add custom MCP'}</span>
          </span>
        </Button>
      }
    >
      {action.error && (
        <div className="p-4">
          <InlineError message={action.error} />
        </div>
      )}
      {notice && (
        <p role="status" className="px-4 py-2.5 text-sm text-muted-foreground">
          {notice}
        </p>
      )}
      {adding && <CustomMcpForm busy={busy} onSubmit={run} onCancel={() => setAdding(false)} />}
      <ServerStatus query={query} empty={!adding && servers.length === 0} filtered={!!needle} />
      {removing && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setRemoving(null);
          }}
          title={`Remove ${removing.name}?`}
          description="Botroom removes this connection and its saved headers. Your bots will lose access to its tools."
          confirmLabel="Remove server"
          cancelLabel="Keep server"
          onConfirm={() => {
            setRemoving(null);
            void run({ action: 'remove', serverId: removing.id });
          }}
        />
      )}
      {servers.map((server) => (
        <div key={server.id} className="flex flex-col gap-2 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h4 className="font-medium">{server.name}</h4>
                <Badge variant="secondary" className="bg-background text-muted-foreground">
                  {server.transport === 'remote_https' ? 'Remote HTTPS' : 'Command'}
                </Badge>
                <span className="text-xs text-muted-foreground">
                  {server.enabled ? 'Enabled' : 'Paused'}
                </span>
              </div>
              <p className="mt-0.5 break-all text-xs text-muted-foreground">
                {server.transport === 'remote_https'
                  ? server.url
                  : [server.command, ...server.args].filter(Boolean).join(' ')}
              </p>
              {server.transport === 'remote_https' && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {server.tools.length} {server.tools.length === 1 ? 'tool' : 'tools'} discovered
                  {server.headerNames.length
                    ? ` · Encrypted headers: ${server.headerNames.join(', ')}`
                    : ''}
                </p>
              )}
              {server.lastError && (
                <p className="mt-1 text-xs text-destructive">{server.lastError}</p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void run({ action: 'toggle', serverId: server.id, enabled: !server.enabled })
                }
              >
                {server.enabled ? 'Pause' : 'Enable'}
              </Button>
              {server.transport === 'remote_https' && (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => void run({ action: 'refresh', serverId: server.id })}
                >
                  <span className="inline-flex items-center gap-1">
                    <RefreshCw aria-hidden className="size-3.5" strokeWidth={1.75} />
                    <span>Refresh</span>
                  </span>
                </Button>
              )}
              <Button variant="destructive" disabled={busy} onClick={() => setRemoving(server)}>
                Remove
              </Button>
            </div>
          </div>
        </div>
      ))}
    </Group>
  );
}
