import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Search, SlidersHorizontal, X } from 'lucide-react';
import type {
  ManagedConnectionChange,
  ManagedConnections,
} from '../../../contracts/generated/api-types.generated.ts';
import {
  Group,
  Help,
  InlineError,
  SectionTitle,
  primaryButton,
  quietButton,
  useAction,
} from '@/forms';
import { cn } from '@/lib';
import type { SectionId } from '@/routes';
import { GoogleServicePicker } from './GoogleServicePicker';
import { Account } from './Account';
import { accountsKey, changeConnection, useManagedConnections } from './accounts-api';
import { appMeta, isConnectableApp } from './app-catalog-meta';
import { CustomMcpSection } from './CustomMcpSection';
import { googleServiceOptions } from './google-services';
import { MoreConnectors } from './MoreConnectors';
import type { App, Send } from './account-types';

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
                <button className={quietButton} onClick={() => void query.refetch()}>
                  Try again
                </button>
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
        <div className="relative">
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            strokeWidth={1.75}
          />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.currentTarget.value)}
            placeholder="Search apps and tools…"
            aria-label="Search apps and tools"
            className="h-10 w-full rounded-[10px] border border-border bg-background pr-9 pl-9 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring"
          />
          {search && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setSearch('')}
              className="absolute top-1/2 right-2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X aria-hidden className="size-3.5" strokeWidth={2} />
            </button>
          )}
        </div>
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="tablist"
          aria-label="Filter apps"
        >
          {CATEGORIES.filter((tab) => tab.id !== 'more' || !!go).map((tab) => {
            const active = category === tab.id;
            const count = tab.id === 'connected' ? connectedCount : null;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setCategory(tab.id)}
                className={cn(
                  'inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors',
                  active
                    ? 'bg-foreground text-background'
                    : 'bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                <span>{tab.label}</span>
                {count !== null && count > 0 && (
                  <span
                    className={cn(
                      'tabular rounded-full px-1.5 py-0.5 text-[10px] leading-none',
                      active ? 'bg-background/20 text-background' : 'bg-background text-foreground',
                    )}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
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
                    <button
                      type="button"
                      className={quietButton}
                      disabled={busy || !data.available}
                      aria-expanded={choosingGoogle}
                      onClick={() => setChoosingGoogle((current) => !current)}
                    >
                      <span className="inline-flex items-center gap-1">
                        <SlidersHorizontal aria-hidden className="size-3.5" strokeWidth={1.75} />
                        <span>Choose services</span>
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    className={hasAccount ? quietButton : primaryButton}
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
                  </button>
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
