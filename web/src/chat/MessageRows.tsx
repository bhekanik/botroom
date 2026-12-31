import type {
  MessageTarget,
  MessageQuote,
} from '../../../contracts/generated/api-types.generated.ts';
import {
  memo,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type PointerEvent,
} from 'react';
import { cn } from '@/lib';
import { renderReply } from './markdown';
import { useKatex } from './math';
import type { ProvenanceSource, DateInfo, SentFile } from '@/data';
import { type MediaSignatures, type EntryId } from '@/transcript';
import { Face } from '@/workspace-context';
import { ProvenanceChip, FromMark } from '@/decision-cards';
import { messageSpeechId } from '@/voice';
import { EditMessage } from './EditMessage';
import { MessageActions } from './MessageActions';
import { QuotedSource } from './message-interaction-context';
import { HowSheet } from './HowSheet';
import { useNerdView } from '@/workspace-context';
import { useHow } from './how-context';
import { MessageBody } from './MessageBody';
import { CallSummaryBanner } from './CallTranscriptDisclosure';
import { SaveMemorySheet } from './SaveMemorySheet';
import { SentFiles } from './SentFiles';
import { useMessageActions } from './use-message-actions';
import { Time } from './MessageTime';
import { Button } from '@/components/ui/button';
export { FailureRow, StoppedRow, StopNoticeRow, NotificationRow } from './MessageFailureRows';

export function DaySeparator({ label, zone }: { label: string; zone: string }) {
  return (
    <div role="separator" aria-label={label} title={zone} className="flex justify-center pt-6 pb-2">
      <span className="text-xs text-muted-foreground">{label}</span>
    </div>
  );
}

export function NewMessagesDivider() {
  return (
    <div
      id="new-messages"
      role="separator"
      aria-label="New messages"
      className="flex scroll-mt-16 items-center gap-3 py-2"
    >
      <span className="h-px flex-1 bg-info/60" />
      <span className="text-xs font-medium text-info">New messages</span>
      <span className="h-px flex-1 bg-info/60" />
    </div>
  );
}

function useLongPress(onLong: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const start = useRef<{ x: number; y: number } | null>(null);
  const cancel = () => {
    clearTimeout(timer.current);
    start.current = null;
  };
  useEffect(() => cancel, []);
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (
        event.pointerType !== 'touch' ||
        (event.target as HTMLElement).closest('a,button,textarea,input,pre')
      )
        return;
      start.current = { x: event.clientX, y: event.clientY };
      timer.current = setTimeout(() => {
        if (window.getSelection()?.toString()) return;
        onLong();
      }, 550);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      if (
        start.current &&
        Math.hypot(event.clientX - start.current.x, event.clientY - start.current.y) > 8
      )
        cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
  };
}

export function UserBubble({
  text,
  replyTo,
  botName,
}: {
  text: string;
  replyTo?: MessageQuote;
  botName: string;
}) {
  return (
    <div
      data-accent="bubble"
      data-message-body
      className="max-w-[80%] whitespace-pre-wrap break-words rounded-[18px] bg-bot-bubble px-4 py-2.5 text-body text-bot-bubble-foreground"
    >
      {replyTo && <QuotedSource quote={replyTo} botName={botName} onBubble />}
      {text}
    </div>
  );
}

export const UserMessage = memo(function UserMessage({
  rowKey,
  text,
  date,
  entryId,
  messageTarget,
  replyTo,
  files,
  anchor,
  superseded,
  edited,
  latest,
  canEdit,
  onShowNewer,
}: {
  rowKey?: string;
  anchor?: string;
  text: string;
  date: DateInfo | null;
  entryId: EntryId | null;
  messageTarget?: MessageTarget;
  replyTo?: MessageQuote;
  files?: readonly SentFile[];
  superseded: boolean;
  edited: boolean;
  latest: boolean;
  canEdit: boolean;
  onShowNewer?: () => void;
}) {
  const api = useMessageActions();
  const [editing, setEditing] = useState(false);
  const [sheet, setSheet] = useState(false);
  const press = useLongPress(() => setSheet(true));
  const timeId = useId();
  const wrapper = useRef<HTMLElement>(null);
  const refocus = useRef(false);
  useEffect(() => {
    if (!editing && refocus.current) {
      refocus.current = false;
      wrapper.current?.focus();
    }
  }, [editing]);
  if (editing) {
    return (
      <div className="flex flex-col items-end gap-1 pt-3">
        <EditMessage
          text={text}
          pending={api.pending.edit}
          onCancel={() => {
            refocus.current = true;
            setEditing(false);
          }}
          onSend={api.sendEdit}
        />
      </div>
    );
  }
  return (
    <article
      ref={wrapper}
      data-sent-message={rowKey}
      {...(anchor ? { 'data-anchor': anchor } : {})}
      aria-label="Your message"
      aria-describedby={date && !superseded ? timeId : undefined}
      data-message
      tabIndex={-1}
      className={cn(
        'group flex flex-col items-end gap-1 rounded-lg pt-3 focus-visible:outline-offset-2',
        superseded && 'opacity-85',
      )}
      data-superseded={superseded || undefined}
      {...(superseded ? {} : press)}
    >
      <SentFiles files={files} />
      <UserBubble text={text} replyTo={replyTo} botName={api.botName} />
      {superseded ? (
        <Replaced text="Replaced by your edit" onShowNewer={onShowNewer} />
      ) : (
        <MessageActions
          target={{
            role: 'user',
            text,
            entryId,
            messageTarget,
            latest,
            canEdit,
            onEdit: () => setEditing(true),
          }}
          api={api}
          sheet={sheet}
          setSheet={setSheet}
          trailing={
            <>
              {edited && <span className="px-1.5 text-xs text-muted-foreground">Edited</span>}
              <Time id={timeId} date={date} className="px-1.5" />
            </>
          }
        />
      )}
    </article>
  );
});

export function PendingUserMessage({
  started,
  text,
  accepted = false,
  day,
  replyTo,
  files,
  botName,
}: {
  text: string;
  started?: number;
  accepted?: boolean;
  day: DateInfo | null;
  replyTo?: MessageQuote;
  files?: readonly SentFile[];
  botName: string;
}) {
  return (
    <>
      {day && <DaySeparator label={day.label} zone={day.zone} />}
      <article
        aria-label={accepted ? 'Your message' : 'Your message, sending'}
        data-pending-message={started}
        className="flex flex-col items-end gap-1 pt-3"
      >
        <SentFiles files={files} />
        <UserBubble text={text} replyTo={replyTo} botName={botName} />
        <p className="min-h-12 pr-1 text-xs text-muted-foreground pointer-coarse:min-h-16">
          {accepted ? 'Sent' : 'Sending…'}
        </p>
      </article>
    </>
  );
}

function useReply(
  text: string,
  media: MediaSignatures | undefined,
  favicons: MediaSignatures | undefined,
  live: boolean,
) {
  const katex = useKatex();
  return useMemo(
    () => renderReply(text, media, favicons, { live, katex }),
    [text, media, favicons, live, katex],
  );
}

const markers = (
  receivedId: number | null,
  anchor: string | undefined,
  live: boolean | undefined,
) => ({
  ...(receivedId != null ? { id: `received-${receivedId}`, 'data-received': receivedId } : {}),
  ...(anchor ? { 'data-anchor': anchor } : {}),
  ...(live ? {} : { 'data-message': '', tabIndex: -1 }),
});

function Gutter({ botId, runStart, live }: { botId: string; runStart: boolean; live?: boolean }) {
  return (
    <div className="w-5 shrink-0 pt-[2px]">
      {runStart && <Face botId={botId} size={20} paused={!live} decorative />}
    </div>
  );
}

function Provenance({ sources, onOpen }: { sources?: ProvenanceSource[]; onOpen: () => void }) {
  const nerd = useNerdView().on;
  if (!sources?.length) return null;
  return nerd ? (
    <ProvenanceChip sources={sources} />
  ) : (
    <FromMark sources={sources} onOpen={onOpen} />
  );
}

function RowHowSheet({
  rowKey,
  onOpenChange,
}: {
  rowKey: string;
  onOpenChange: (open: boolean) => void;
}) {
  const detailOf = useHow();
  return <HowSheet open onOpenChange={onOpenChange} detail={detailOf(rowKey)} />;
}

function BotReplyActions({
  target,
  chatId,
  date,
  timeId,
  ...actions
}: Omit<ComponentProps<typeof MessageActions>, 'target' | 'trailing'> & {
  target: Omit<
    Extract<ComponentProps<typeof MessageActions>['target'], { role: 'bot' }>,
    'speechId'
  >;
  chatId: string | null | undefined;
  date: DateInfo | null;
  timeId: string;
}) {
  return (
    <MessageActions
      {...actions}
      target={{
        ...target,
        speechId: messageSpeechId(chatId ?? null, target.receivedId, target.text),
      }}
      trailing={<Time id={timeId} date={date} className="px-1.5" />}
    />
  );
}

export const BotMessage = memo(function BotMessage({
  rowKey,
  messageTarget,
  botId,
  botName,
  chatId,
  text,
  date,
  receivedId,
  runStart,
  live,
  anchor,
  callSummaryId,
  entryId = null,
  superseded = false,
  latest = false,
  canRegenerate = false,
  onShowNewer,
  media,
  favicons,
  provenance,
}: {
  rowKey?: string;
  messageTarget?: MessageTarget;
  botId: string;
  chatId?: string | null;
  botName: string;
  text: string;
  date: DateInfo | null;
  receivedId: number | null;
  runStart: boolean;
  live?: boolean;
  anchor?: string;
  callSummaryId?: string;
  entryId?: EntryId | null;
  superseded?: boolean;
  latest?: boolean;
  canRegenerate?: boolean;
  onShowNewer?: () => void;
  media?: MediaSignatures;
  favicons?: MediaSignatures;
  provenance?: ProvenanceSource[];
}) {
  const reply = useReply(text, media, favicons, !!live);
  const api = useMessageActions();
  const [sheet, setSheet] = useState(false);
  const [how, setHow] = useState(false);
  const press = useLongPress(() => setSheet(true));
  const timeId = useId();
  const actions = !live && !superseded;
  return (
    <article
      {...markers(receivedId, anchor, live)}
      {...(actions ? press : {})}
      aria-label={`${botName} said`}
      aria-describedby={date && actions ? timeId : undefined}
      data-superseded={superseded || undefined}
      className={cn(
        'group relative flex gap-3 rounded-lg animate-rise focus-visible:outline-offset-2',
        runStart ? 'pt-4' : 'pt-2',
      )}
    >
      <Gutter botId={botId} runStart={runStart} live={live} />
      <div className={cn('min-w-0 flex-1', superseded && 'opacity-60')}>
        <CallSummaryBanner live={live} callId={callSummaryId} botName={botName} />
        <div data-message-body className="prose-bot">
          <MessageBody
            html={reply.html}
            entryId={entryId}
            actions={!live}
            live={!!live}
            media={reply}
          />
          {live && <span aria-hidden className="live-caret" />}
        </div>
        {!live && <Provenance sources={provenance} onOpen={() => setHow(true)} />}
        {superseded && (
          <Replaced text="Replaced by a newer reply" onShowNewer={onShowNewer} className="mt-1" />
        )}
        {actions && (
          <BotReplyActions
            api={api}
            sheet={sheet}
            setSheet={setSheet}
            target={{
              role: 'bot',
              text,
              entryId,
              messageTarget,
              receivedId,
              botName,
              latest,
              canRegenerate,
              onHow: rowKey ? () => setHow(true) : undefined,
            }}
            chatId={chatId}
            date={date}
            timeId={timeId}
          />
        )}
      </div>
      {how && rowKey && <RowHowSheet rowKey={rowKey} onOpenChange={setHow} />}
      <SaveMemorySheet
        target={api.memory}
        onClose={() => api.saveMemory(null)}
        onOpenMemory={() => api.openPanel('memory')}
      />
    </article>
  );
});

function Replaced({
  text,
  onShowNewer,
  className,
}: {
  text: string;
  onShowNewer?: () => void;
  className?: string;
}) {
  return (
    <p className={cn('pr-1 text-xs text-muted-foreground', className)}>
      {text}
      {onShowNewer && (
        <>
          {' · '}
          <Button onClick={onShowNewer} variant="link" className="font-normal">
            Show newer
          </Button>
        </>
      )}
    </p>
  );
}
