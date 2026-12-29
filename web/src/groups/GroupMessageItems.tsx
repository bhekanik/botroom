import { memo, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { cn } from '@/lib';
import {
  renderReply,
  useKatex,
  DaySeparator,
  MessageActions,
  MessageBody,
  useMessageCopy,
  FailureActions,
  PastFailure,
  QuotedSource,
  type MessageActionsApi,
} from '@/chat';
import { Face } from '@/workspace-context';
import { dateInfo, groupKey, type Transcript, type TranscriptItem } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { Initials } from '@/sharing';
import { OwnGroupBubble } from './SentInGroup';
import { WhatBotSawSheet } from './WhatBotSawSheet';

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
            data-group-entry={item.id}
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
  const copy = useMessageCopy();
  const api = useMemo<MessageActionsApi>(
    () => ({
      canWrite: writable,
      inGroup: false,
      reply: onReply,
      copy,
    }),
    [writable, onReply, copy],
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
      <div data-sent-message={item.id} className="flex flex-col items-end gap-1 pt-3" title={time}>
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
          <div
            data-message-body
            className="rounded-[18px] border border-border bg-card px-4 py-2.5 text-body text-foreground whitespace-pre-wrap break-words"
          >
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
          <div data-message-body className="prose-bot">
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
