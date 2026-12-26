import { useId, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib';
import type { Chat, DateInfo } from '@/data';
import { STOPPED_BEFORE_FINISHED } from '@/transcript';
import { Face } from '@/workspace-context';
import { useWorkspace } from '@/workspace-context';
import { FailureActions, NoRetryNote } from './FailureActions';
import { DoctorLine } from './DoctorLine';
import { Time } from './MessageTime';
import { Button } from '@/components/ui/button';

type Failure = { kind: string; text: string };

const PAST_FAILURE = 'An earlier try didn’t finish';
const RECOVERING = 'Trying again…';
const UNKNOWN_FAILURE = 'Something went wrong';
const CUT_WORDS = {
  interrupted: 'This reply was cut off before it finished',
  expired: 'This ran out of time before it finished',
} as const;

export function FailureRow({
  botId,
  chatId,
  text,
  date,
  receivedId,
  failure,
  latest,
  ended = false,
  recovering = false,
}: {
  botId: string;
  chatId: string | null;
  text: string;
  date: DateInfo | null;
  receivedId: number | null;
  failure: Failure | null;
  latest: boolean;
  ended?: boolean;
  recovering?: boolean;
}) {
  const { chat } = useWorkspace();
  const current = latest || ended;
  const received =
    receivedId != null ? { id: `received-${receivedId}`, 'data-received': receivedId } : {};
  if (recovering)
    return (
      <div {...received} data-failure="recovering" className="flex gap-3 pt-4 animate-rise">
        <div className="w-5 shrink-0 pt-0.5">
          <Face botId={botId} size={20} decorative />
        </div>
        <p className="min-w-0 flex-1 text-body text-muted-foreground">
          {failure?.text ?? UNKNOWN_FAILURE}. {RECOVERING}
        </p>
      </div>
    );
  if (!current)
    return (
      <div {...received} data-failure="past" className="flex gap-3 pt-3">
        <div className="w-5 shrink-0" />
        <PastFailure text={text} failure={failure} />
      </div>
    );
  const scheduled = latest && chat?.id === chatId && chat?.doctor?.status === 'waiting';
  return (
    <div
      {...received}
      data-failure={scheduled ? 'scheduled' : 'current'}
      className="flex gap-3 pt-4 animate-rise"
    >
      <div className="w-5 shrink-0 pt-0.5">
        <Face botId={botId} size={20} state={scheduled ? 'waiting' : 'failed'} paused decorative />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-body text-foreground">
          {!scheduled && (
            <>
              <span className="font-medium text-destructive">Couldn’t finish</span>
              <span className="text-muted-foreground"> · </span>
            </>
          )}
          {failure?.text ?? <span className="break-words">{text}</span>}
        </p>
        <FailureNextSteps
          chatId={chatId}
          botId={botId}
          ended={ended}
          failure={failure}
          latest={latest}
        />
        <div className="mt-2 flex items-start gap-3 text-sm">
          {failure && text && <FailureDetails text={text} label="Details" />}
          <span className="flex h-6 shrink-0 items-center">
            <Time date={date} />
          </span>
        </div>
      </div>
    </div>
  );
}

export function PastFailure({
  text,
  failure,
}: {
  text: string;
  failure: Pick<Failure, 'text'> | null;
}) {
  return (
    <FailureDetails
      text={text}
      label={failure ? `${PAST_FAILURE}: ${failure.text}` : PAST_FAILURE}
    />
  );
}

function FailureDetails({ text, label }: { text: string; label: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className={cn('min-w-0', open && 'flex-1')}>
      <Button
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
        variant="quiet"
        className="h-auto min-h-6 max-w-full justify-start text-left whitespace-normal"
      >
        <ChevronRight
          aria-hidden
          className={cn(
            'mt-[5px] size-3.5 shrink-0 self-start transition-transform duration-[120ms]',
            open && 'rotate-90',
          )}
          strokeWidth={1.75}
        />
        {label}
      </Button>
      {open && (
        <pre
          id={id}
          className="mt-1 max-h-48 overflow-auto rounded-[10px] border border-border bg-card px-3 py-2 font-mono text-[13px] leading-5 whitespace-pre-wrap break-words text-muted-foreground"
        >
          {text}
        </pre>
      )}
    </div>
  );
}

type NextSteps = { botId: string; ended: boolean; failure: Failure | null; latest: boolean };

function FailureNextSteps({ chatId, ...steps }: NextSteps & { chatId: string | null }) {
  const { chat } = useWorkspace();
  if (!chatId || chat?.id !== chatId) return null;
  const doctor = steps.latest ? chat.doctor : null;
  const toldByRow = doctor?.reason === 'tools' && chat.retry?.startedWork;
  const line = doctor && !toldByRow ? <DoctorLine chatId={chatId} doctor={doctor} /> : null;
  if (steps.failure && chat.retry)
    return (
      <RetrySteps
        {...steps}
        chat={chat}
        failure={steps.failure}
        line={line}
        booked={doctor?.status === 'waiting'}
      />
    );
  return (
    <>
      {steps.ended && !chat.retry && <NoRetryNote chat={chat} />}
      {line}
    </>
  );
}

function RetrySteps({
  chat,
  botId,
  failure,
  latest,
  line,
  booked,
}: NextSteps & { chat: Chat; failure: Failure; line: ReactNode; booked: boolean }) {
  const { refresh } = useWorkspace();
  return (
    <>
      <FailureActions
        target={{ kind: 'chat', chatId: chat.id }}
        chatId={chat.id}
        botId={botId}
        latest={latest}
        canRetry={chat.retry?.canRetry === true}
        failedModels={chat.retry?.failedModels ?? []}
        kind={failure.kind}
        keepable={chat.access?.mine !== false}
        startedWork={chat.retry?.startedWork === true}
        scheduled={booked ? line : null}
        onDone={refresh}
      />
      {!booked && line}
    </>
  );
}

export function StoppedRow({
  botId,
  chatId,
  latest,
  cut,
  alone = false,
}: {
  botId: string;
  chatId: string | null;
  latest: boolean;
  cut?: 'interrupted' | 'expired' | undefined;
  alone?: boolean | undefined;
}) {
  const { chat, refresh } = useWorkspace();
  return (
    <div className={cn('flex gap-3', alone ? 'pt-4' : 'pt-1')}>
      <div className="w-5 shrink-0 pt-0.5">
        {alone && <Face botId={botId} size={20} state="failed" paused decorative />}
      </div>
      <div className="min-w-0 flex-1">
        <p className={alone ? 'text-body text-foreground' : 'text-sm text-muted-foreground'}>
          {cut ? CUT_WORDS[cut] : STOPPED_BEFORE_FINISHED}
        </p>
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
            startedWork={chat.retry.startedWork === true}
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
        <Button
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          variant="quiet"
          className="h-7 gap-1.5"
        >
          <ChevronRight
            aria-hidden
            className={cn('size-3.5 transition-transform duration-[120ms]', open && 'rotate-90')}
            strokeWidth={1.75}
          />
          {label}
          <span className="text-xs">· Automatic</span>
        </Button>
        {open && (
          <pre className="mt-1 max-h-72 overflow-auto rounded-[10px] border border-border bg-card px-3 py-2 font-mono text-[13px] leading-5 whitespace-pre-wrap text-muted-foreground">
            {text}
          </pre>
        )}
      </div>
    </div>
  );
}
