import { useCallback, useEffect, useState, type ComponentProps, type RefObject } from 'react';
import { QuotedSource, returnSend, useSendMotion } from '@/chat';
import { cn } from '@/lib';

type GroupPost = {
  operationId: string;
  addressed: readonly string[];
  text: string;
  replyTo?: ComponentProps<typeof QuotedSource>['quote'] | null;
};

export type GroupSendEvent =
  | ({ type: 'sending' } & GroupPost)
  | { type: 'accepted'; operationId: string; itemId: string }
  | { type: 'failed'; operationId: string };
type GroupSend = GroupPost & { groupId: string; itemId: string | null };

export function useGroupSends(
  groupId: string,
  items: readonly { id: string }[],
  scroller: RefObject<HTMLElement | null>,
) {
  const [sends, setSends] = useState<readonly GroupSend[]>([]);
  const onSend = useCallback(
    (event: GroupSendEvent) => {
      const { operationId } = event;
      if (event.type === 'failed') returnSend(operationId);
      setSends((before) => {
        const others = before.filter((send) => send.operationId !== operationId);
        if (event.type === 'failed') return others;
        if (event.type === 'sending') return [...others, { ...event, groupId, itemId: null }];
        return before.map((send) =>
          send.operationId === operationId ? { ...send, itemId: event.itemId } : send,
        );
      });
    },
    [groupId],
  );
  const local = sends.filter((send) => send.groupId === groupId);
  const arrived = arrivedIn(items);
  useSendMotion(
    scroller,
    local.map((send) => ({
      id: send.operationId,
      accepted: !!send.itemId,
      saved: arrived(send) ? (send.itemId ?? undefined) : undefined,
    })),
  );
  const done = sends.some(arrived);
  useEffect(() => {
    if (done) setSends((before) => before.filter((send) => !arrivedIn(items)(send)));
  }, [done, items]);
  return {
    onSend,
    sends: local.filter((send) => !arrived(send)),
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
      data-message-body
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
      data-pending-message={send.operationId}
      className="flex flex-col items-end gap-1 pt-3"
    >
      <OwnGroupBubble
        text={send.text}
        singleBot={singleBot}
        replyTo={send.replyTo}
        botName={send.replyTo?.authorName ?? 'A bot'}
      />
      <p className="min-h-8 pr-1 text-xs text-muted-foreground pointer-coarse:min-h-12">
        {accepted ? 'Sent' : 'Sending…'}
      </p>
    </article>
  );
}
