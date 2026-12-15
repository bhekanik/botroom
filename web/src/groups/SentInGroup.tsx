import { useCallback, useEffect, useState, type ComponentProps } from 'react';
import { QuotedSource } from '@/chat';
import { cn } from '@/lib';

export type GroupSendEvent =
  | { type: 'sending'; operationId: string; text: string }
  | { type: 'accepted'; operationId: string; itemId: string }
  | { type: 'failed'; operationId: string };
type GroupSend = { groupId: string; operationId: string; text: string; itemId: string | null };

export function useGroupSends(groupId: string, items: readonly { id: string }[]) {
  const [sends, setSends] = useState<readonly GroupSend[]>([]);
  const onSend = useCallback(
    (event: GroupSendEvent) => {
      const { operationId } = event;
      setSends((before) => {
        const others = before.filter((send) => send.operationId !== operationId);
        if (event.type === 'failed') return others;
        if (event.type === 'sending')
          return [...others, { groupId, operationId, text: event.text, itemId: null }];
        return before.map((send) =>
          send.operationId === operationId ? { ...send, itemId: event.itemId } : send,
        );
      });
    },
    [groupId],
  );
  const done = sends.some(arrivedIn(items));
  useEffect(() => {
    if (done) setSends((before) => before.filter((send) => !arrivedIn(items)(send)));
  }, [done, items]);
  return {
    onSend,
    sends: sends.filter((send) => send.groupId === groupId && !arrivedIn(items)(send)),
  };
}

const arrivedIn = (items: readonly { id: string }[]) => (send: GroupSend) =>
  send.itemId !== null && items.some((item) => item.id === send.itemId);

export function OwnGroupBubble({
  text,
  singleBot,
  replyTo,
  botName,
}: {
  text: string;
  singleBot: boolean;
  replyTo?: ComponentProps<typeof QuotedSource>['quote'] | null;
  botName?: string;
}) {
  return (
    <div
      data-accent={singleBot ? 'bubble' : undefined}
      className={cn(
        'max-w-[80%] rounded-[18px] px-4 py-2.5 text-body whitespace-pre-wrap break-words',
        singleBot ? 'bg-bot-bubble text-bot-bubble-foreground' : 'bg-accent text-foreground',
      )}
    >
      {replyTo && botName && (
        <QuotedSource quote={replyTo} botName={botName} onBubble={singleBot} />
      )}
      {text}
    </div>
  );
}

export function SentInGroup({ send, singleBot = false }: { send: GroupSend; singleBot?: boolean }) {
  const accepted = send.itemId !== null;
  return (
    <article
      aria-label={accepted ? 'Your message' : 'Your message, sending'}
      data-pending-message
      className="flex animate-rise flex-col items-end gap-1 pt-3"
    >
      <OwnGroupBubble text={send.text} singleBot={singleBot} />
      <p className="pr-1 text-xs text-muted-foreground">{accepted ? 'Sent' : 'Sending…'}</p>
    </article>
  );
}
