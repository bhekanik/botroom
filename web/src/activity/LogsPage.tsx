import { useMemo } from 'react';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { ChevronDown, ChevronLeft, ScrollText } from 'lucide-react';
import { age, dateInfo, settingsState, type Bot } from '@/data';
import { cn } from '@/lib';
import { useWorkspace } from '@/workspace-context';
import { Disclosure, Group, Row } from '@/forms';
import { activitySentence } from './activity-words';
import { LogsDeliveriesSection } from './LogsDeliveriesSection';
import { LogsHeartbeatsSection } from './LogsHeartbeatsSection';
import { LogsRequestsSection } from './LogsRequestsSection';
import { LogsCallsSection } from './LogsCallsSection';
import { LogsMeetingsSection } from './LogsMeetingsSection';
import { type LogTab } from './logs-params';

const TABS: readonly { id: LogTab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'heartbeats', label: 'Heartbeats' },
  { id: 'deliveries', label: 'Deliveries' },
  { id: 'requests', label: 'Requests' },
  { id: 'calls', label: 'Calls' },
  { id: 'meetings', label: 'Meetings' },
  { id: 'activity', label: 'Activity' },
];

function relative(at: number | null): string {
  const short = age(at);
  return short === 'now' ? 'Just now' : `${short} ago`;
}

function LogsHeader({ activeBot, narrow }: { activeBot: Bot | null; narrow: boolean }) {
  return (
    <header
      className={cn(
        'shrink-0 px-4 pt-[env(safe-area-inset-top)]',
        narrow && 'border-b border-border',
      )}
    >
      <div
        className={cn(
          'relative flex h-16 items-center gap-3',
          !narrow && 'mx-auto max-w-[720px] px-2 sm:px-6',
        )}
      >
        {narrow && (
          <Link
            to={activeBot ? '/b/$botId' : '/'}
            params={activeBot ? { botId: activeBot.id } : undefined}
            aria-label={activeBot ? `Back to ${activeBot.name}` : 'All bots'}
            className="absolute left-0 flex size-9 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <ChevronLeft className="size-5" strokeWidth={1.75} />
          </Link>
        )}
        <div className={cn('flex min-w-0 flex-1 items-center gap-2.5', narrow && 'pl-10')}>
          <ScrollText
            aria-hidden
            className="size-5 shrink-0 text-muted-foreground"
            strokeWidth={1.75}
          />
          <h1 id="logs-heading" className="truncate text-lg font-semibold tracking-tight">
            {activeBot ? `${activeBot.name} logs` : 'Activity & logs'}
          </h1>
        </div>
        {activeBot && (
          <Link
            to="/b/$botId"
            params={{ botId: activeBot.id }}
            className="inline-flex h-8 shrink-0 items-center rounded-[10px] border border-border px-3 text-sm text-foreground transition-colors duration-[120ms] hover:bg-accent"
          >
            Open chat
          </Link>
        )}
      </div>
    </header>
  );
}

function LogsFilterBar({
  activeTab,
  selectedBot,
  bots,
  onSelectTab,
  onSelectBot,
}: {
  activeTab: LogTab;
  selectedBot: string | null;
  bots: readonly Bot[];
  onSelectTab: (tab: LogTab) => void;
  onSelectBot: (botId: string | undefined) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div role="group" aria-label="Filter logs" className="flex flex-wrap gap-1.5">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={activeTab === item.id}
            onClick={() => onSelectTab(item.id)}
            className={cn(
              'h-8 rounded-full border px-3 text-sm transition-colors duration-[120ms]',
              activeTab === item.id
                ? 'border-transparent bg-accent text-foreground'
                : 'border-border text-muted-foreground hover:bg-accent/60 hover:text-foreground',
            )}
          >
            {item.label}
          </button>
        ))}
      </div>
      <label className="relative flex items-center text-sm text-muted-foreground">
        <span className="sr-only">Filter by bot</span>
        <select
          aria-label="Filter by bot"
          value={selectedBot ?? ''}
          onChange={(event) => onSelectBot(event.target.value || undefined)}
          className="h-8 appearance-none rounded-[10px] border border-border bg-background pr-8 pl-3 text-sm text-foreground transition-colors duration-[120ms] hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          <option value="">All bots</option>
          {bots.map((bot) => (
            <option key={bot.id} value={bot.id}>
              {bot.name}
            </option>
          ))}
        </select>
        <ChevronDown
          aria-hidden
          className="pointer-events-none absolute right-2.5 size-3.5 text-muted-foreground"
          strokeWidth={1.75}
        />
      </label>
    </div>
  );
}

function LogsActivitySection({ selectedBot }: { selectedBot: string | null }) {
  const { state } = useWorkspace();
  const { activity } = useMemo(() => settingsState(state), [state]);
  const botOfChat = (chatId: string) =>
    state.bots.find((b) => b.id === state.chats.find((c) => c.id === chatId)?.botId)?.name;
  const activityRows = useMemo(() => {
    const filtered = selectedBot
      ? activity.filter((row) => {
          if (!row.chatId) return false;
          const chat = state.chats.find((c) => c.id === row.chatId);
          return chat?.botId === selectedBot;
        })
      : activity;
    return filtered.slice(0, 80);
  }, [activity, selectedBot, state.chats]);

  return (
    <div className="flex flex-col gap-2">
      <Group title="Activity" headingLevel="h2">
        {activityRows.length ? (
          <ol
            aria-label="Workspace activity"
            tabIndex={0}
            className="scroll-quiet flex max-h-[420px] flex-col overflow-y-auto rounded-[10px] py-1"
          >
            {activityRows.map((row) => {
              const when = dateInfo(row.created, state.settings.timezone);
              return (
                <li key={row.id} className="grid grid-cols-[64px_1fr] gap-3 px-4 py-1.5 text-sm">
                  {when ? (
                    <time
                      className="tabular text-muted-foreground"
                      dateTime={when.iso}
                      title={when.full}
                    >
                      {relative(row.created)}
                    </time>
                  ) : (
                    <span />
                  )}
                  <span className="min-w-0 break-words">{activitySentence(row, botOfChat)}</span>
                </li>
              );
            })}
          </ol>
        ) : (
          <Row label="No activity yet" help="Tool calls and hand-offs between bots appear here." />
        )}
      </Group>
      {activityRows.length > 0 && (
        <Disclosure summary="Raw activity log">
          <pre
            className="scroll-quiet mt-2 max-h-56 overflow-auto rounded-[10px] bg-card p-3 font-mono text-xs whitespace-pre-wrap break-words text-muted-foreground"
            tabIndex={0}
            aria-label="Activity as logged"
          >
            {activityRows
              .map(
                (row) =>
                  `${dateInfo(row.created, state.settings.timezone)?.iso ?? '—'}  ${row.kind}  ${row.text}`,
              )
              .join('\n')}
          </pre>
        </Disclosure>
      )}
    </div>
  );
}

export function LogsPage() {
  const { state, narrow } = useWorkspace();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { bot?: string; tab?: LogTab };
  const selectedBot = search.bot && state.bots.some((b) => b.id === search.bot) ? search.bot : null;
  const activeTab: LogTab = search.tab ?? 'all';
  const activeBot = selectedBot ? (state.bots.find((b) => b.id === selectedBot) ?? null) : null;

  const setFilter = (next: { bot?: string | undefined; tab?: LogTab | undefined }) => {
    void navigate({
      to: '/logs',
      search: (prev) => ({
        ...prev,
        ...('bot' in next ? { bot: next.bot } : {}),
        ...('tab' in next ? { tab: next.tab === 'all' ? undefined : next.tab } : {}),
      }),
      replace: true,
    });
  };

  const show = (tab: Exclude<LogTab, 'all'>) => activeTab === 'all' || activeTab === tab;

  return (
    <section aria-labelledby="logs-heading" className="flex h-full min-h-0 flex-col">
      <LogsHeader activeBot={activeBot} narrow={narrow} />
      <div className="scroll-quiet min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[720px] flex-col gap-6 px-4 pt-2 pb-10 sm:px-6">
          <LogsFilterBar
            activeTab={activeTab}
            selectedBot={selectedBot}
            bots={state.bots}
            onSelectTab={(tab) => setFilter({ tab })}
            onSelectBot={(bot) => setFilter({ bot })}
          />
          {show('heartbeats') && (
            <LogsHeartbeatsSection
              botId={selectedBot}
              bots={state.bots}
              showEmpty={activeTab === 'heartbeats'}
            />
          )}
          {show('deliveries') && (
            <LogsDeliveriesSection
              botId={selectedBot}
              bots={state.bots}
              showEmpty={activeTab === 'deliveries'}
            />
          )}
          {show('requests') && (
            <LogsRequestsSection
              botId={selectedBot}
              bots={state.bots}
              showEmpty={activeTab === 'requests'}
            />
          )}
          {show('calls') && (
            <LogsCallsSection
              botId={selectedBot}
              bots={state.bots}
              showEmpty={activeTab === 'calls'}
            />
          )}
          {show('meetings') && (
            <LogsMeetingsSection
              botId={selectedBot}
              bots={state.bots}
              showEmpty={activeTab === 'meetings'}
            />
          )}
          {show('activity') && <LogsActivitySection selectedBot={selectedBot} />}
        </div>
      </div>
    </section>
  );
}
