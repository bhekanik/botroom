import { useMemo } from 'react';
import { useWorkspace } from '@/workspace-context';
import { age, dateInfo, settingsState } from '@/data';
import { useLive, type LiveStatus } from '@/live';
import { useQuery } from '@tanstack/react-query';
import { activitySentence } from '@/activity';
import { TokensSection } from './TokensSection';
import { Disclosure, Group, Row, SectionTitle } from '@/forms';
import { trustQuery } from '@/trust';
import { TrustNumbers } from './TrustNumbers';
import { Button } from '@/components/ui/button';

export function AdvancedSection() {
  const { state } = useWorkspace();
  const { status, offline, catchingUp } = useLive();
  const { activity } = useMemo(() => settingsState(state), [state]);
  const trust = useQuery(trustQuery);
  const metrics = trust.data?.metrics;
  const rows = activity.slice(0, 60);
  const botOfChat = (chatId: string) =>
    state.bots.find((b) => b.id === state.chats.find((c) => c.id === chatId)?.botId)?.name;
  return (
    <div className="flex flex-col gap-7">
      <SectionTitle>Advanced</SectionTitle>
      <div className="flex flex-col gap-2">
        <Group title="Activity">
          {rows.length ? (
            <ol
              aria-label="Workspace activity"
              tabIndex={0}
              className="flex max-h-[320px] flex-col overflow-y-auto scroll-quiet rounded-[10px] py-1"
            >
              {rows.map((row) => {
                const when = dateInfo(row.created, state.settings.timezone);
                return (
                  <li key={row.id} className="grid grid-cols-[64px_1fr] gap-3 px-4 py-1.5 text-sm">
                    {when ? (
                      <time
                        className="text-muted-foreground tabular"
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
            <Row label="Nothing yet" help="Tool calls and hand-offs between bots appear here." />
          )}
        </Group>
        {rows.length > 0 && (
          <Disclosure>
            <pre
              className="scroll-quiet mt-2 max-h-56 overflow-auto rounded-[10px] bg-card p-3 font-mono text-xs whitespace-pre-wrap break-words text-muted-foreground"
              tabIndex={0}
              aria-label="Activity as logged"
            >
              {rows
                .map(
                  (row) =>
                    `${dateInfo(row.created, state.settings.timezone)?.iso ?? '—'}  ${row.kind}  ${row.text}`,
                )
                .join('\n')}
            </pre>
          </Disclosure>
        )}
      </div>
      {metrics?.cardsPerMarkedReply && <TrustNumbers metrics={metrics} />}
      {trust.isError && (
        <Row label="Couldn’t load approval numbers.">
          <Button
            variant="outline"
            disabled={trust.isFetching}
            onClick={() => void trust.refetch()}
          >
            Try again
          </Button>
        </Row>
      )}
      <TokensSection />
      <Group title="Diagnostics">
        <Row label="Live updates">
          <span className="text-sm text-muted-foreground">
            {offline
              ? 'Offline'
              : status === 'live' && catchingUp
                ? 'Updating…'
                : liveStatus(status)}
          </span>
        </Row>
      </Group>
    </div>
  );
}

function relative(at: number | null): string {
  const short = age(at);
  return short === 'now' ? 'Just now' : `${short} ago`;
}

function liveStatus(status: LiveStatus): string {
  switch (status) {
    case 'live':
      return 'Connected';
    case 'down':
      return 'Reconnecting…';
    case 'connecting':
      return 'Connecting…';
  }
}
