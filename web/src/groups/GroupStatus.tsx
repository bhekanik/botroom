import { useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { BandLight, StopRunButton, isStopRetryOpen } from '@/chat';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { groupKey, type Transcript } from '@/data';
import { useDismissed } from '@/lib';
import { useLive } from '@/live';
import { Face, useWorkspace } from '@/workspace-context';

function WorkingStatus({
  row,
  name,
  children,
}: {
  row: Transcript['status'][number] | { botId: string; state: 'sending' };
  name: string;
  children: ReactNode;
}) {
  const { state } = useWorkspace();
  const { status } = useLive();
  const [arrival] = useState(() => crypto.randomUUID());
  const seed = !('chatId' in row)
    ? arrival
    : (state.chats.find((chat) => chat.id === row.chatId)?.lastRunId ?? arrival);
  const words = !('chatId' in row)
    ? `Sending to ${name}…`
    : `${name} is ${row.state === 'working' ? 'working' : 'thinking'}${row.askerName ? ` · for ${row.askerName}` : ''}`;
  return (
    <div className="flex h-12 items-center gap-3 text-base font-medium text-muted-foreground">
      <span className="animate-face-in inline-flex size-10 shrink-0 items-center justify-center">
        <Face
          botId={row.botId}
          size={40}
          state={!('chatId' in row) ? 'idle' : row.state === 'working' ? 'working' : 'thinking'}
          decorative
          perform={{ seed, words }}
        />
      </span>
      <span
        role="status"
        className="status-band"
        data-band={status === 'down' ? 'paused' : 'running'}
      >
        {words}
        <BandLight words={words} />
      </span>
      {children}
    </div>
  );
}

function keyedQueue(queued: Transcript['queued']) {
  const seen = new Map<string, number>();
  return queued.map((row) => {
    const asked = JSON.stringify([row.botId, row.askerName]);
    const earlier = seen.get(asked) ?? 0;
    seen.set(asked, earlier + 1);
    return { key: `${asked}:${earlier}`, row };
  });
}

export function Status({
  transcript,
  addressed = [],
}: {
  transcript: Transcript;
  addressed?: string[];
}) {
  const { state, openChat, refresh } = useWorkspace();
  const client = useQueryClient();
  const name = (id: string) => state.bots.find((bot) => bot.id === id)?.name ?? 'A bot';
  const refreshGroup = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: groupKey(transcript.group.id) }),
      refresh(),
    ]);
  };
  const dismissed = useDismissed();
  const stopRetry = transcript.stopRetry.filter((retry) => isStopRetryOpen(retry, dismissed));
  const retryOf = (chatId: string) => stopRetry.find((row) => row.chatId === chatId);
  const stop = (row: Transcript['status'][number]) => {
    const retry = retryOf(row.chatId);
    const runId = row.forYou && row.stopRunId ? row.stopRunId : retry?.runId;
    return runId ? (
      <StopRunButton
        key={runId}
        runId={runId}
        label={`Stop ${name(row.botId)}’s run`}
        retry={retry?.runId === runId ? retry : null}
        refresh={refreshGroup}
      />
    ) : null;
  };
  const unfinished = stopRetry.filter(
    (retry) => !transcript.status.some((row) => row.chatId === retry.chatId),
  );
  const rows = [
    ...transcript.status,
    ...[...new Set(addressed)]
      .filter(
        (id) =>
          !transcript.status.some((row) => row.botId === id) &&
          !transcript.queued.some((row) => row.botId === id),
      )
      .map((botId) => ({ botId, state: 'sending' as const })),
  ];
  if (!rows.length && !transcript.queued.length && !unfinished.length) return null;
  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col gap-2 px-4 pb-2">
      {rows.map((row) =>
        row.state === 'waiting' ? (
          <Card size="none" key={row.chatId} className="flex-row items-center gap-3 px-4 py-3">
            <Face
              botId={row.botId}
              size={20}
              state="waiting"
              decorative
              perform={{ seed: row.chatId, words: 'Waiting', active: false }}
            />
            <div className="min-w-0 flex-1">
              <p className="text-base font-medium text-foreground">
                {row.forYou
                  ? `${name(row.botId)} needs you`
                  : `${name(row.botId)} is waiting for ${row.askerName ?? 'someone'}`}
              </p>
              <p className="text-sm text-muted-foreground">
                {row.forYou
                  ? 'Review it in its thread. Only you see the details.'
                  : `Only ${row.askerName ?? 'they'} sees the details and decides.`}
              </p>
            </div>
            {row.forYou && (
              <Button onClick={() => openChat(row.botId, row.chatId, row.target ?? undefined)}>
                Review
              </Button>
            )}
            {stop(row)}
          </Card>
        ) : (
          <WorkingStatus key={row.botId} row={row} name={name(row.botId)}>
            {'chatId' in row && stop(row)}
          </WorkingStatus>
        ),
      )}
      {unfinished.map((retry) => (
        <Card
          size="none"
          key={retry.chatId}
          className="flex-row flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3"
        >
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">
            {name(retry.botId)} stopped, but part of your Stop didn’t finish.
          </p>
          <StopRunButton
            key={retry.runId}
            runId={retry.runId}
            label={`Stop ${name(retry.botId)}’s run`}
            retry={retry}
            refresh={refreshGroup}
          />
        </Card>
      ))}
      {keyedQueue(transcript.queued).map(({ key, row }) => (
        <p key={key} className="pl-[30px] text-xs text-muted-foreground">
          {name(row.botId)} answers {row.askerName ?? 'someone'} next
        </p>
      ))}
    </div>
  );
}
