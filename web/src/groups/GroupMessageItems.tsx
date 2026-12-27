import { memo, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { cn, useDismissed } from '@/lib';
import {
  renderReply,
  useKatex,
  DaySeparator,
  MessageActions,
  MessageBody,
  FailureActions,
  PastFailure,
  QuotedSource,
  BandLight,
  StopRunButton,
  isStopRetryOpen,
  type MessageActionsApi,
} from '@/chat';
import { copyText } from '@/transcript';
import { Face } from '@/workspace-context';
import { dateInfo, groupKey, type Transcript, type TranscriptItem } from '@/data';
import { useLive } from '@/live';
import { useWorkspace } from '@/workspace-context';
import { useToast } from '@/components';
import { Initials } from '@/sharing';
import { OwnGroupBubble } from './SentInGroup';
import { WhatBotSawSheet } from './WhatBotSawSheet';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

export const Items = memo(function Items({
  transcript,
  singleBot,
  zone,
  onReply,
  writable,
  sourceNodes,
}: {
  transcript: Transcript;
  singleBot: boolean;
  zone: string | null;
  onReply: (item: TranscriptItem, name: string) => void;
  writable: boolean;
  sourceNodes: Map<string, HTMLLIElement>;
}) {
  const { state } = useWorkspace();
  let lastDay = '';
  const lastFailure = new Map<string, string>();
  for (const item of transcript.items)
    if (item.kind === 'bot' && item.botId) lastFailure.set(item.botId, item.failed ? item.id : '');
  return (
    <ol aria-label="Messages" className="flex flex-col">
      {transcript.items.map((item, index) => {
        const day = dateInfo(item.at, zone);
        const separator = day && day.key !== lastDay ? day.label : null;
        if (day) lastDay = day.key;
        const previous = transcript.items[index - 1];
        const first =
          !previous ||
          previous.kind !== item.kind ||
          previous.author !== item.author ||
          previous.botId !== item.botId ||
          !!separator;
        return (
          <li
            key={item.id}
            tabIndex={-1}
            className="rounded-[12px] outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
            ref={(node) => {
              if (node) sourceNodes.set(item.id, node);
              else sourceNodes.delete(item.id);
            }}
          >
            {separator && <DaySeparator label={separator} zone={zone ?? ''} />}
            <Item
              item={item}
              first={first}
              botName={state.bots.find((bot) => bot.id === item.botId)?.name ?? 'A bot'}
              time={day?.time ?? ''}
              retry={
                item.failed && item.botId && lastFailure.get(item.botId) === item.id
                  ? (transcript.retry.find((r) => r.botId === item.botId) ?? null)
                  : null
              }
              past={
                !!item.failed &&
                !!item.botId &&
                (lastFailure.get(item.botId) !== item.id ||
                  transcript.status.some((row) => row.botId === item.botId))
              }
              groupId={transcript.group.id}
              singleBot={singleBot}
              onReply={() =>
                onReply(item, state.bots.find((bot) => bot.id === item.botId)?.name ?? 'Someone')
              }
              writable={writable}
            />
          </li>
        );
      })}
    </ol>
  );
});

function GroupMessageActions({
  item,
  botName,
  groupId,
  writable,
  onReply,
}: {
  item: TranscriptItem;
  botName: string;
  groupId: string;
  writable: boolean;
  onReply: () => void;
}) {
  const [sheet, setSheet] = useState(false);
  const [saw, setSaw] = useState(false);
  const toast = useToast();
  const api = useMemo<MessageActionsApi>(
    () => ({
      canWrite: writable,
      inGroup: false,
      reply: onReply,
      copy: async (text, done = 'Copied') => {
        const ok = await copyText(text);
        toast.show(ok ? done : 'Couldn’t copy. Select the text and copy it yourself.');
        return ok;
      },
    }),
    [writable, onReply, toast],
  );
  const text = item.failed ?? item.body;
  const messageTarget = { entryId: item.id, messageIndex: 0 };
  const windowed = item.kind === 'bot' && item.windowed === true ? item.runId : null;
  return (
    <>
      <MessageActions
        api={api}
        sheet={sheet}
        setSheet={setSheet}
        align={item.you ? 'end' : 'start'}
        target={
          item.kind === 'bot'
            ? {
                role: 'bot',
                text,
                entryId: null,
                receivedId: null,
                speechId: `group:${item.id}`,
                botName,
                latest: true,
                canRegenerate: false,
                messageTarget,
                ...(windowed ? { onSaw: () => setSaw(true) } : {}),
              }
            : {
                role: 'user',
                text,
                entryId: null,
                latest: true,
                canEdit: false,
                onEdit: () => {},
                messageTarget,
              }
        }
      />
      {saw && windowed && (
        <WhatBotSawSheet groupId={groupId} runId={windowed} onOpenChange={setSaw} />
      )}
    </>
  );
}

type GroupRetry = Transcript['retry'][number];

function Item({
  item,
  first,
  botName,
  time,
  retry,
  past,
  groupId,
  singleBot,
  onReply,
  writable,
}: {
  onReply: () => void;
  writable: boolean;
  item: TranscriptItem;
  first: boolean;
  botName: string;
  time: string;
  retry: GroupRetry | null;
  past: boolean;
  groupId: string;
  singleBot: boolean;
}) {
  if (item.kind === 'system')
    return <p className="pt-4 text-center text-xs text-muted-foreground">{item.body}</p>;
  if (item.kind === 'person' && item.you) {
    return (
      <div className="flex flex-col items-end gap-1 pt-3" title={time}>
        <OwnGroupBubble
          text={item.body}
          singleBot={singleBot}
          replyTo={item.replyTo}
          botName={botName}
        />
        <GroupMessageActions
          item={item}
          botName={botName}
          groupId={groupId}
          writable={writable}
          onReply={onReply}
        />
      </div>
    );
  }
  if (item.kind === 'person') {
    return (
      <div className={cn('flex gap-3', first ? 'pt-4' : 'pt-1.5')} title={time}>
        <div className="w-5 shrink-0 pt-[22px]">
          {first && <Initials name={item.authorName ?? '?'} size={20} />}
        </div>
        <div className="flex max-w-[80%] min-w-0 flex-col items-start gap-1">
          {first && (
            <span className="pl-1 text-xs font-medium text-muted-foreground">
              {item.authorName ?? 'Someone'}
            </span>
          )}
          <div className="rounded-[18px] border border-border bg-card px-4 py-2.5 text-body text-foreground whitespace-pre-wrap break-words">
            {item.replyTo && <QuotedSource quote={item.replyTo} botName={botName} />}
            {item.body}
          </div>
          <GroupMessageActions
            item={item}
            botName={botName}
            groupId={groupId}
            writable={writable}
            onReply={onReply}
          />
        </div>
      </div>
    );
  }
  return (
    <BotItem
      item={item}
      first={first}
      botName={botName}
      time={time}
      retry={retry}
      past={past}
      groupId={groupId}
      onReply={onReply}
      writable={writable}
    />
  );
}

function BotItem({
  item,
  first,
  botName,
  time,
  retry,
  past,
  groupId,
  onReply,
  writable,
}: {
  onReply: () => void;
  writable: boolean;
  item: TranscriptItem;
  first: boolean;
  botName: string;
  time: string;
  retry: GroupRetry | null;
  past: boolean;
  groupId: string;
}) {
  const katex = useKatex();
  const reply = useMemo(
    () => renderReply(item.body, undefined, undefined, { katex }),
    [item.body, katex],
  );
  const { refresh } = useWorkspace();
  const client = useQueryClient();
  const done = async () => {
    await Promise.all([client.invalidateQueries({ queryKey: groupKey(groupId) }), refresh()]);
  };
  return (
    <article
      aria-label={`${botName} said`}
      className={cn('flex gap-3', first ? 'pt-4' : 'pt-2')}
      title={time}
    >
      <div className="w-5 shrink-0 pt-[22px]">
        {first && item.botId && <Face botId={item.botId} size={20} paused decorative />}
      </div>
      <div className="min-w-0 flex-1">
        {first && (
          <span className="block pb-1 text-xs font-medium text-muted-foreground">{botName}</span>
        )}
        {item.failed && past ? (
          <PastFailure text={item.failed} failure={item.failure ?? null} />
        ) : item.failed ? (
          <>
            <p className="text-body">
              <span className="font-medium text-destructive">Couldn’t finish</span>
              <span className="text-muted-foreground"> · </span>
              <span className="break-words">{item.failure?.text ?? item.failed}</span>
            </p>
            {item.failure && item.botId && item.chatId && (
              <FailureActions
                target={{ kind: 'group', groupId, botId: item.botId }}
                chatId={item.chatId}
                botId={item.botId}
                latest={!!retry}
                canRetry={retry?.canRetry === true}
                startedWork={retry?.startedWork === true}
                failedModels={retry?.failedModels ?? []}
                kind={item.failure.kind}
                keepable={false}
                onDone={done}
              />
            )}
          </>
        ) : (
          <div className="prose-bot">
            <MessageBody html={reply.html} entryId={null} actions media={reply} />
          </div>
        )}
        {item.waitingOn.length > 0 && (
          <p className="pt-1 text-xs text-muted-foreground">
            Waiting on {item.waitingOn.join(' and ')}.
          </p>
        )}
        <GroupMessageActions
          item={item}
          botName={botName}
          groupId={groupId}
          writable={writable}
          onReply={onReply}
        />
      </div>
    </article>
  );
}

function WorkingStatus({
  row,
  name,
  children,
}: {
  row: Transcript['status'][number];
  name: string;
  children: ReactNode;
}) {
  const { state } = useWorkspace();
  const { status } = useLive();
  const [arrival] = useState(() => crypto.randomUUID());
  const seed = state.chats.find((chat) => chat.id === row.chatId)?.lastRunId ?? arrival;
  const words = `${name} is ${row.state === 'working' ? 'working' : 'thinking'}${row.askerName ? ` · for ${row.askerName}` : ''}`;
  return (
    <div className="flex h-12 items-center gap-3 text-base font-medium text-muted-foreground">
      <span className="animate-face-in inline-flex size-10 shrink-0 items-center justify-center">
        <Face
          botId={row.botId}
          size={40}
          state={row.state === 'working' ? 'working' : 'thinking'}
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

export function Status({ transcript }: { transcript: Transcript }) {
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
  if (!transcript.status.length && !transcript.queued.length && !unfinished.length) return null;
  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col gap-2 px-4 pb-2">
      {transcript.status.map((row) =>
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
          <WorkingStatus key={row.chatId} row={row} name={name(row.botId)}>
            {stop(row)}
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
