import { useId, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib';
import type { DateInfo } from '@/data';
import { STOPPED_BEFORE_FINISHED } from '@/transcript';
import { Face } from '@/workspace-context';
import { useWorkspace } from '@/workspace-context';
import { FailureActions, NoRetryNote } from './FailureActions';
import { DoctorLine } from './DoctorLine';
import { Time } from './MessageTime';

type Failure = { kind: string; text: string };

export function FailureRow({
  botId,
  chatId,
  text,
  date,
  receivedId,
  failure,
  latest,
  ended = false,
}: {
  botId: string;
  chatId: string | null;
  text: string;
  date: DateInfo | null;
  receivedId: number | null;
  failure: Failure | null;
  latest: boolean;
  ended?: boolean;
}) {
  const detailsId = useId();
  const [open, setOpen] = useState(false);
  const headline = failure?.text ?? null;
  return (
    <div
      {...(receivedId != null ? { id: `received-${receivedId}`, 'data-received': receivedId } : {})}
      className="flex gap-3 pt-4 animate-rise"
    >
      <div className="w-5 shrink-0 pt-0.5">
        <Face botId={botId} size={20} state="failed" paused decorative />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-body text-foreground">
          <span className="font-medium text-destructive">Couldn’t run</span>
          <span className="text-muted-foreground"> · </span>
          {headline ?? <span className="break-words">{text}</span>}
        </p>
        {headline && text && (
          <>
            <button
              type="button"
              aria-expanded={open}
              aria-controls={detailsId}
              onClick={() => setOpen(!open)}
              className="mt-1 flex h-6 items-center gap-1 rounded-md text-sm text-muted-foreground transition-colors duration-[120ms] hover:text-foreground"
            >
              <ChevronRight
                aria-hidden
                className={cn(
                  'size-3.5 transition-transform duration-[120ms]',
                  open && 'rotate-90',
                )}
                strokeWidth={1.75}
              />
              Details
            </button>
            {open && (
              <pre
                id={detailsId}
                className="mt-1 max-h-48 overflow-auto rounded-[10px] border border-border bg-card px-3 py-2 font-mono text-[13px] leading-5 whitespace-pre-wrap break-words text-muted-foreground"
              >
                {text}
              </pre>
            )}
          </>
        )}
        <FailureNextSteps
          chatId={chatId}
          botId={botId}
          ended={ended}
          failure={failure}
          latest={latest}
        />
        <div className="mt-1 flex items-center gap-3 text-sm">
          <Time date={date} />
        </div>
      </div>
    </div>
  );
}

function FailureNextSteps({
  chatId,
  botId,
  ended,
  failure,
  latest,
}: {
  chatId: string | null;
  botId: string;
  ended: boolean;
  failure: Failure | null;
  latest: boolean;
}) {
  const { chat, refresh } = useWorkspace();
  if (!chatId || chat?.id !== chatId) return null;
  return (
    <>
      {ended && !chat.retry ? (
        <NoRetryNote chat={chat} />
      ) : (
        failure && (
          <FailureActions
            target={{ kind: 'chat', chatId }}
            chatId={chatId}
            botId={botId}
            latest={latest && !!chat.retry}
            canRetry={chat.retry?.canRetry === true}
            failedModels={chat.retry?.failedModels ?? []}
            kind={failure.kind}
            keepable={chat.access?.mine !== false}
            onDone={refresh}
          />
        )
      )}
      {latest && chat.doctor && <DoctorLine chatId={chatId} doctor={chat.doctor} />}
    </>
  );
}

export function StoppedRow({
  botId,
  chatId,
  latest,
}: {
  botId: string;
  chatId: string | null;
  latest: boolean;
}) {
  const { chat, refresh } = useWorkspace();
  return (
    <div className="flex gap-3 pt-1">
      <div className="w-5 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="text-sm text-muted-foreground">{STOPPED_BEFORE_FINISHED}</p>
        {latest && chatId && chat && chat.id === chatId && chat.retry && (
          <FailureActions
            target={{ kind: 'chat', chatId }}
            chatId={chatId}
            botId={botId}
            latest
            canRetry={chat.retry.canRetry === true}
            failedModels={chat.retry.failedModels ?? []}
            kind="interrupted"
            keepable={chat.access?.mine !== false}
            onDone={refresh}
          />
        )}
      </div>
    </div>
  );
}

export function StopNoticeRow({
  botId,
  text,
  anchor,
}: {
  botId: string;
  text: string;
  anchor: string;
}) {
  return (
    <div
      role="note"
      data-anchor={anchor}
      data-stop-notice
      tabIndex={-1}
      className="flex gap-3 pt-4 focus-visible:outline-offset-2"
    >
      <div className="w-5 shrink-0 pt-0.5">
        <Face botId={botId} size={20} state="failed" paused decorative />
      </div>
      <p className="min-w-0 flex-1 text-body text-foreground">{text}</p>
    </div>
  );
}

export function NotificationRow({
  label,
  text,
  anchor,
}: {
  label: string;
  text: string;
  anchor?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div
      {...(anchor ? { 'data-anchor': anchor, tabIndex: -1 } : {})}
      className="flex gap-3 pt-3 focus-visible:outline-offset-2"
    >
      <div className="w-5 shrink-0" />
      <div className="min-w-0 flex-1">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex h-7 items-center gap-1.5 rounded-md text-sm text-muted-foreground transition-colors duration-[120ms] hover:text-foreground"
        >
          <ChevronRight
            aria-hidden
            className={cn('size-3.5 transition-transform duration-[120ms]', open && 'rotate-90')}
            strokeWidth={1.75}
          />
          {label}
          <span className="text-xs">· Automatic</span>
        </button>
        {open && (
          <pre className="mt-1 max-h-72 overflow-auto rounded-[10px] border border-border bg-card px-3 py-2 font-mono text-[13px] leading-5 whitespace-pre-wrap text-muted-foreground">
            {text}
          </pre>
        )}
      </div>
    </div>
  );
}
