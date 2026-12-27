import { useEffect, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { cn } from '@/lib';
import { cancelJob, chatAttempts, dismissConversationRequest, retryLine } from '@/data';
import { waitingCards, workFeedback, type FeedbackInput, type PendingFeedback } from '@/transcript';
import { useLive } from '@/live';
import { Face } from '@/workspace-context';
import { usePrefersReducedMotion, PERFORMING } from '@/faces';
import { useWorkspace } from '@/workspace-context';
import { useAction } from '@/forms';
import { useSettingsNavigation } from '@/routes';
import { BandLight } from './BandLight';
import { CancelTaskDialog } from './CancelTaskDialog';
import { Button } from '@/components/ui/button';

const LEAVE_MS = 120;

function SetUpComputer() {
  const settings = useSettingsNavigation();
  return (
    <Button
      variant="ghost"
      size="sm"
      className="text-foreground/80"
      onClick={() => settings.open('computers')}
    >
      Set up a computer
    </Button>
  );
}
function OpenActivity() {
  const settings = useSettingsNavigation();
  return (
    <Button
      variant="ghost"
      size="sm"
      className="text-foreground/80"
      onClick={() => settings.open('advanced')}
    >
      Open activity
    </Button>
  );
}

function useHeldLabel(label: string, live: boolean, ms: number, scope: string | null): string {
  const [held, setHeld] = useState({ scope, label: '' });
  useEffect(() => {
    if (label) {
      setHeld({ scope, label: live ? label : '' });
      return;
    }
    if (!held.label || held.scope !== scope || ms <= 0) return;
    const timer = setTimeout(() => setHeld({ scope, label: '' }), ms);
    return () => clearTimeout(timer);
  }, [label, live, ms, held.label, held.scope, scope]);
  return label || (ms > 0 && held.scope === scope ? held.label : '');
}

function feedbackFlags(
  feedback: ReturnType<typeof workFeedback>,
  hasBot: boolean,
  failureSeen: boolean,
) {
  const failed =
    !feedback.active && (feedback.job?.kind === 'no_eligible_computer' || feedback.failed === true);
  return {
    failed,
    performing: feedback.active && !failed && hasBot,
    told: failureSeen && feedback.ended === true,
  };
}

export function StatusLine({
  input,
  onShowFailure,
  failureSeen = false,
  onShowAsk,
  acknowledging = null,
  notice = null,
}: {
  input: FeedbackInput;
  onShowFailure?: (() => void) | undefined;
  failureSeen?: boolean;
  onShowAsk?: (() => void) | undefined;
  acknowledging?: string | null;
  notice?: string | null;
}) {
  const { bot, chat, state } = useWorkspace();
  const { status: stream } = useLive();
  const reduced = usePrefersReducedMotion();
  const [, tick] = useState(0);
  const feedback = workFeedback({ ...input, now: Date.now() });
  const { failed, performing, told } = feedbackFlags(feedback, !!bot, failureSeen);
  useEffect(() => {
    if (!feedback.active) return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [feedback.active]);
  const label = useHeldLabel(
    feedback.label,
    feedback.active,
    reduced ? 0 : LEAVE_MS,
    chat?.id ?? null,
  );
  const retry = state.viewSettings.nerdView
    ? retryLine(chatAttempts(chat), state.models, !!chat?.busy)
    : null;
  return (
    <div
      id="work-status"
      tabIndex={-1}
      className={cn(
        'mx-auto mb-3 flex h-12 w-full max-w-[720px] shrink-0 items-center gap-3 px-4 outline-none',
        !label && !retry && !notice && 'invisible opacity-0',
        !feedback.label && !!label && 'opacity-0',
        'transition-opacity duration-[120ms] motion-reduce:transition-none',
      )}
    >
      {bot && label && !told && <StatusFace words={feedback.label} performing={performing} />}
      <StatusAnnouncement
        label={label}
        told={told}
        failed={failed}
        performing={performing}
        paused={stream === 'down'}
        acknowledging={acknowledging}
        notice={notice}
      />
      <ModelRetry retry={retry} label={feedback.label} />
      <StatusElapsed elapsed={feedback.elapsed} reduced={reduced} />
      <StatusActions
        job={feedback.job}
        pending={feedback.pending}
        showActivity={feedback.activity === true}
        hasLabel={!!label}
        onShowAsk={onShowAsk}
        onShowFailure={told ? undefined : onShowFailure}
      />
    </div>
  );
}

function ModelRetry({ retry, label }: { retry: string | null; label: string }) {
  if (!retry) return null;
  return (
    <span
      data-model-retry
      className={cn('min-w-0 truncate text-sm text-muted-foreground', label && 'hidden sm:inline')}
      title={retry}
    >
      {label ? `· ${retry}` : retry}
    </span>
  );
}

function StatusFace({ words, performing }: { words: string; performing: boolean }) {
  const { bot, chat, activity } = useWorkspace();
  if (!bot) return null;
  const activeState = activity(bot.id).state;
  const faceState = performing && !PERFORMING.has(activeState) ? 'thinking' : undefined;
  return (
    <span className="animate-face-in inline-flex size-10 shrink-0 items-center justify-center">
      <Face
        botId={bot.id}
        size={40}
        state={faceState}
        decorative
        perform={{
          seed: chat?.lastRunId ?? `${chat?.id ?? bot.id}:${chat?.runStarted ?? ''}`,
          words: words,
          active: performing,
        }}
      />
    </span>
  );
}

function StatusAnnouncement({
  label,
  told,
  failed,
  performing,
  paused,
  acknowledging,
  notice,
}: {
  label: string;
  told: boolean;
  failed: boolean;
  performing: boolean;
  paused: boolean;
  acknowledging: string | null;
  notice: string | null;
}) {
  return (
    <span
      role="status"
      title={(!told && label) || undefined}
      className={cn(
        'min-w-0 truncate text-base font-medium',
        failed ? 'text-destructive' : 'text-muted-foreground',
      )}
    >
      {acknowledging && <span className="sr-only">{acknowledging} </span>}
      {notice && <span className="sr-only">{notice} </span>}
      {label && (
        <span
          key={label}
          data-band={performing ? (paused ? 'paused' : 'running') : undefined}
          className={cn(told ? 'sr-only' : 'animate-fade-in', performing && 'status-band')}
        >
          {label}
          {performing && <BandLight words={label} />}
        </span>
      )}
    </span>
  );
}

function StatusElapsed({ elapsed, reduced }: { elapsed: string; reduced: boolean }) {
  if (!elapsed) return null;
  const seconds = /^(\d+)s$/.exec(elapsed)?.[1];
  if (seconds !== undefined && Number(seconds) < 10 && !reduced) return null;
  return (
    <span aria-hidden className="tabular shrink-0 text-xs text-muted-foreground">
      {elapsed}
    </span>
  );
}

function PendingStatusActions({
  pending,
  onShowAsk,
}: {
  pending: PendingFeedback | undefined;
  onShowAsk: (() => void) | undefined;
}) {
  const { bot, chat, state, refresh } = useWorkspace();
  const navigate = useNavigate();
  const dismissal = useAction();
  const dismissing = dismissal.pending !== null;
  if (!pending) return null;
  const openRequests = () =>
    void navigate({ to: '.', search: (prev) => ({ ...prev, panel: 'work', card: undefined }) });
  const openItem = () => {
    if (pending.chatId === chat?.id && document.getElementById(pending.target) && onShowAsk) {
      onShowAsk();
      return;
    }
    if (pending.chatId === chat?.id && waitingCards(state).has(pending.target)) {
      void navigate({ to: '.', search: (prev) => ({ ...prev, card: pending.target }) });
      return;
    }
    if (bot && pending.chatId && pending.chatId !== chat?.id) {
      void navigate({
        to: '/b/$botId/c/$chatId',
        params: { botId: bot.id, chatId: pending.chatId },
        search: (prev) => ({ ...prev, card: pending.target }),
      });
      return;
    }
    openRequests();
  };
  const canDismiss = pending.target.startsWith('conversation-');
  const dismissItem = () =>
    dismissal.run(pending.target, async () => {
      await dismissConversationRequest(pending.chatId, pending.target);
      await refresh(chat?.id ?? pending.chatId);
    });
  return (
    <span className="flex shrink-0 items-center gap-1">
      <Button variant="ghost" size="sm" className="text-foreground/80" onClick={openItem}>
        {pending.actionLabel}
      </Button>
      {canDismiss && (
        <Button
          variant="ghost"
          size="sm"
          className="text-foreground/80"
          disabled={dismissing}
          aria-label="Dismiss question"
          onClick={() => void dismissItem()}
        >
          {dismissing ? 'Dismissing…' : 'Dismiss'}
        </Button>
      )}
      {canDismiss && dismissal.error && (
        <span role="alert" className="min-w-0 truncate text-xs text-destructive">
          {dismissal.error}
        </span>
      )}
      {pending.count > 1 && (
        <Button variant="ghost" size="sm" className="text-foreground/80" onClick={openRequests}>
          {pending.count} waiting
        </Button>
      )}
    </span>
  );
}

function FallbackShowAction({
  pending,
  hasLabel,
  onShowAsk,
  onShowFailure,
}: {
  pending: PendingFeedback | undefined;
  hasLabel: boolean;
  onShowAsk: (() => void) | undefined;
  onShowFailure: (() => void) | undefined;
}) {
  const { chat } = useWorkspace();
  if (pending) return null;
  if (onShowAsk && hasLabel) {
    return (
      <Button variant="ghost" size="sm" className="text-foreground/80" onClick={onShowAsk}>
        Show
      </Button>
    );
  }
  if (!onShowAsk && onShowFailure && chat?.retry) {
    return (
      <Button variant="ghost" size="sm" className="text-foreground/80" onClick={onShowFailure}>
        Show
      </Button>
    );
  }
  return null;
}

function StatusActions({
  job,
  pending,
  showActivity,
  hasLabel,
  onShowAsk,
  onShowFailure,
}: {
  job: ReturnType<typeof workFeedback>['job'];
  pending: PendingFeedback | undefined;
  showActivity: boolean;
  hasLabel: boolean;
  onShowAsk: (() => void) | undefined;
  onShowFailure: (() => void) | undefined;
}) {
  const { bot, refresh } = useWorkspace();
  const cancel = useAction();
  const [confirmCancel, setConfirmCancel] = useState<string | null>(null);
  const waiting = job?.kind === 'waiting' ? job : null;
  return (
    <>
      {waiting && (
        <Button
          disabled={cancel.pending !== null}
          variant="ghost"
          size="sm"
          className="text-foreground/80"
          onClick={() => setConfirmCancel(waiting.id)}
        >
          Cancel
        </Button>
      )}
      <CancelTaskDialog
        open={confirmCancel !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmCancel(null);
        }}
        botName={bot?.name ?? 'The bot'}
        onConfirm={() => {
          const id = confirmCancel;
          if (id)
            void cancel.run('cancel', async () => {
              await cancelJob(id);
              await refresh();
            });
        }}
      />
      {job?.kind === 'no_eligible_computer' && <SetUpComputer />}
      {showActivity && <OpenActivity />}
      {pending && hasLabel && <PendingStatusActions pending={pending} onShowAsk={onShowAsk} />}
      <FallbackShowAction
        pending={pending}
        hasLabel={hasLabel}
        onShowAsk={onShowAsk}
        onShowFailure={onShowFailure}
      />
      {waiting && cancel.error && (
        <span role="alert" className="min-w-0 truncate text-xs text-destructive">
          {cancel.error}
        </span>
      )}
    </>
  );
}
