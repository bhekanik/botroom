import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Search, SlidersHorizontal, X } from 'lucide-react';
import type {
  ManagedConnectionChange,
  ManagedConnections,
} from '../../../contracts/generated/api-types.generated.ts';
import { Group, Help, InlineError, SectionTitle, useAction } from '@/forms';
import type { SectionId } from '@/routes';
import { GoogleServicePicker } from './GoogleServicePicker';
import { Account } from './Account';
import { accountsKey, changeConnection, useManagedConnections } from './accounts-api';
import { appMeta, isConnectableApp } from './app-catalog-meta';
import { CustomMcpSection } from './CustomMcpSection';
import { googleServiceOptions } from './google-services';
import { MoreConnectors } from './MoreConnectors';
import type { App, Send } from './account-types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/components/ui/input-group';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';

type Link = { connectionId: string; url: string };
type Category = 'all' | 'connected' | 'apps' | 'mcp' | 'more';
type DirectConnectApp = Exclude<
  Extract<ManagedConnectionChange, { action: 'connect' }>,
  { app: 'googlesuper' }
>['app'];

const ALL_GOOGLE_SERVICES = googleServiceOptions.map((option) => option.id);

const CATEGORIES: readonly { id: Category; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'connected', label: 'Connected' },
  { id: 'apps', label: 'Apps' },
  { id: 'mcp', label: 'Custom MCP' },
  { id: 'more', label: 'Home & search' },
];

export function AccountsSection({ go }: { go?: (section: SectionId) => void }) {
  const query = useManagedConnections();
  return (
    <div className="flex flex-col gap-6">
      <SectionTitle>App connections</SectionTitle>
      {query.data ? (
        <Accounts data={query.data} go={go} />
      ) : (
        <Group title="Your apps">
          <div className="p-4">
            {query.isPending ? (
              <p role="status">Loading your apps…</p>
            ) : (
              <>
                <p role="alert">Your apps could not load.</p>
                <Button variant="outline" onClick={() => void query.refetch()}>
                  Try again
                </Button>
              </>
            )}
          </div>
        </Group>
      )}
    </div>
  );
}

function matchesSearch(app: App, needle: string): boolean {
  if (!needle) return true;
  const meta = appMeta(app.id);
  return (
    app.name.toLowerCase().includes(needle) ||
    app.id.toLowerCase().includes(needle) ||
    meta.description.toLowerCase().includes(needle) ||
    meta.keywords.includes(needle) ||
    app.connections.some(
      (c) => c.label.toLowerCase().includes(needle) || c.identity?.toLowerCase().includes(needle),
    )
  );
}

function Accounts({ data, go }: { data: ManagedConnections; go?: (section: SectionId) => void }) {
  const client = useQueryClient(),
    action = useAction();
  const [link, setLink] = useState<Link | null>(null);
  const [notice, setNotice] = useState('');
  const [choosingGoogle, setChoosingGoogle] = useState(false);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<Category>('all');
  const busy = !!action.pending;
  const waiting = data.apps.some((app) =>
    app.connections.some((c) => c.state === 'pending' || c.reconnecting),
  );
  const connectedCount = data.apps.reduce(
    (sum, app) => sum + app.connections.filter((c) => c.state === 'ready').length,
    0,
  );
  const send: Send = async (command, openTab = false) => {
    const signInTab = openTab ? window.open('about:blank', '_blank') : null;
    if (signInTab) signInTab.opener = null;
    const ok = await action.run(command.action, async () => {
      const receipt = await changeConnection(command);
      client.setQueryData(accountsKey, receipt.view);
      setLink(receipt.connect ?? (command.action === 'check' ? link : null));
      if (signInTab && !signInTab.closed) {
        if (receipt.connect) signInTab.location.replace(receipt.connect.url);
        else signInTab.close();
      }
      setNotice(
        receipt.notice ??
          (command.action === 'remove' ? 'Removed. Your bots can no longer use it.' : ''),
      );
    });
    if (!ok) {
      signInTab?.close();
      await client.invalidateQueries({ queryKey: accountsKey });
    }
    return ok;
  };
  useEffect(() => {
    if (!waiting || !data.available) return;
    const check = () => {
      if (document.visibilityState === 'visible' && !action.pending) void send({ action: 'check' });
    };
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  });

  const needle = search.trim().toLowerCase();
  const visibleApps =
    category === 'more' || category === 'mcp'
      ? []
      : data.apps.filter((app) => {
          if (category === 'connected' && !app.connections.length) return false;
          return matchesSearch(app, needle);
        });
  const showMcp = category === 'all' || category === 'mcp';
  const showMore = !!go && (category === 'all' || category === 'more');

  return (
    <>
      <div className="flex flex-col gap-3">
        <InputGroup>
          <InputGroupAddon>
            <Search aria-hidden strokeWidth={1.75} />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            value={search}
            onChange={(event) => setSearch(event.currentTarget.value)}
            placeholder="Search apps and tools…"
            aria-label="Search apps and tools"
          />
          {search && (
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                size="icon-xs"
                aria-label="Clear search"
                onClick={() => setSearch('')}
              >
                <X aria-hidden strokeWidth={1.75} />
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>
        <ToggleGroup
          aria-label="Filter apps"
          variant="pill"
          deselectable={false}
          value={[category]}
          onValueChange={([next]) => {
            const picked = CATEGORIES.find((tab) => tab.id === next);
            if (picked) setCategory(picked.id);
          }}
          className="flex-wrap"
        >
          {CATEGORIES.filter((tab) => tab.id !== 'more' || !!go).map((tab) => (
            <ToggleGroupItem key={tab.id} value={tab.id}>
              {tab.label}
              {tab.id === 'connected' && connectedCount > 0 && (
                <Badge variant="outline" className="tabular h-4 px-1.5">
                  {connectedCount}
                </Badge>
              )}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      {data.notice && <Help>{data.notice}</Help>}
      <InlineError message={action.error} />
      {notice && (
        <p role="status" className="text-sm text-muted-foreground">
          {notice}
        </p>
      )}

      {visibleApps.map((app) => {
        const appId = app.id;
        const google = appId === 'googlesuper';
        const connectable = isConnectableApp(appId);
        const meta = appMeta(appId);
        const Icon = meta.icon;
        const hasAccount = google
          ? app.connections.some((connection) => connection.identity !== null)
          : app.connections.length > 0;
        const readyCount = app.connections.filter((c) => c.state === 'ready').length;
        return (
          <Group
            key={appId}
            title={connectable ? app.name : `Earlier ${app.name} connections`}
            action={
              connectable && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {google && (
                    <Button
                      variant="outline"
                      disabled={busy || !data.available}
                      aria-expanded={choosingGoogle}
                      onClick={() => setChoosingGoogle((current) => !current)}
                    >
                      <span className="inline-flex items-center gap-1">
                        <SlidersHorizontal aria-hidden className="size-3.5" strokeWidth={1.75} />
                        <span>Choose services</span>
                      </span>
                    </Button>
                  )}
                  <Button
                    variant={hasAccount ? 'outline' : 'default'}
                    disabled={busy || !data.available}
                    onClick={() => {
                      if (google) {
                        setChoosingGoogle(false);
                        void send(
                          { action: 'connect', app: 'googlesuper', services: ALL_GOOGLE_SERVICES },
                          true,
                        );
                      } else {
                        void send({ action: 'connect', app: appId as DirectConnectApp }, true);
                      }
                    }}
                  >
                    {hasAccount ? 'Connect another' : 'Connect'} {app.name}
                  </Button>
                </div>
              )
            }
          >
            {google && choosingGoogle && (
              <div className="p-4">
                <GoogleServicePicker
                  busy={busy}
                  onCancel={() => setChoosingGoogle(false)}
                  onContinue={async (services) => {
                    if (await send({ action: 'connect', app: 'googlesuper', services }, true))
                      setChoosingGoogle(false);
                  }}
                />
              </div>
            )}
            {app.connections.length === 0 && !(google && choosingGoogle) && (
              <div className="flex items-center justify-between gap-3 p-4">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-background/80 text-muted-foreground">
                    <Icon aria-hidden className="size-4" strokeWidth={1.75} />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm text-foreground">{meta.description}</p>
                    <p className="text-xs text-muted-foreground">Not connected</p>
                  </div>
                </div>
              </div>
            )}
            {app.connections.length > 0 && readyCount > 0 && (
              <div className="flex items-center gap-2 px-4 py-2 text-xs text-muted-foreground">
                <Icon aria-hidden className="size-3.5 shrink-0" strokeWidth={1.75} />
                <span>{meta.description}</span>
              </div>
            )}
            {app.connections.map((c) => (
              <Account
                key={c.id}
                app={app}
                connection={c}
                link={link?.connectionId === c.id ? link.url : null}
                available={data.available}
                busy={busy}
                send={send}
              />
            ))}
          </Group>
        );
      })}

      {category === 'connected' && visibleApps.length === 0 && (
        <Group title="Connected">
          <p className="p-4 text-sm text-muted-foreground">
            {needle ? 'No connected apps match that search.' : 'No apps connected yet.'}
          </p>
        </Group>
      )}

      {showMcp && <CustomMcpSection search={search} />}

      {showMore && <MoreConnectors query={search} go={go} showEmpty={category === 'more'} />}

      <Help>
        Your own bots can read these accounts when you talk to them privately. Other people’s bots
        and shared conversations never use them. When a bot wants to send, create or change
        something outside your own account, you see the exact change on a card first.
      </Help>
    </>
  );
}
