import { useState } from 'react';
import { Eye, Hand, Loader2, Monitor, Undo2, X } from 'lucide-react';
import {
  dismissTakeoverBotComputer,
  handBackBotComputer,
  hasAvailableComputerHost,
  panelSnapshot,
  stillOf,
  takeOverBotComputer,
  type Bot,
  type CloudJob,
  type WorkspaceState,
} from '@/data';
import { IconTip } from '@/components';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib';
import { usePanelRoute, useSettingsNavigation } from '@/routes';
import { useWorkspace } from '@/workspace-context';
import { Card } from '@/components/ui/card';

type BarMode = 'needs-you' | 'held' | 'working' | 'no-computer';
type BusyState = 'takeover' | 'handback' | 'dismiss' | null;

function describeBar(bot: Bot, chatId: string | null, state: WorkspaceState) {
  const snap = panelSnapshot(state);
  const botComputer = snap.botComputers.get(bot.id);
  const botJob =
    snap.cloud?.jobs.find(
      (job) => !job.owner && (job.state === 'leased' || job.state === 'waiting_controller'),
    ) ?? null;
  const held = botJob?.heldByYou === true || botComputer?.controlledBy === 'you';
  const hasPendingCredential = Boolean(
    chatId &&
    state.credentialRequests?.some((card) => card.chatId === chatId && card.status === 'pending'),
  );
  const needsYou =
    !held && !hasPendingCredential && (botJob?.needsYou === true || botComputer?.needsYou === true);
  const working = botComputer?.inUse === true || botComputer?.state === 'starting';
  if (!held && !needsYou && !working) {
    const waitingJob = chatId
      ? snap.jobs.find(
          (job) =>
            job.chatId === chatId &&
            (job.status === 'waiting_worker' || job.status === 'waiting_resource'),
        )
      : null;
    const hasOnlineHost = hasAvailableComputerHost(state.workers, snap.cloud);
    if (waitingJob && !hasOnlineHost) {
      return {
        mode: 'no-computer' as BarMode,
        botJob: null,
        heading: `${bot.name} is waiting for a computer`,
        detail:
          'No computer is connected yet. Connect a computer or enable bot computers in Settings.',
      };
    }
    return null;
  }

  const mode: BarMode = needsYou ? 'needs-you' : held ? 'held' : 'working';
  const reason = botJob?.needsReason || botComputer?.needsReason || null;
  const still = stillOf(snap.cloud, bot.id);

  if (mode === 'needs-you') {
    return {
      mode,
      botJob,
      heading: `${bot.name} needs you in its browser`,
      detail: reason || 'Complete the verification or sign-in, then tap Hand back.',
    };
  }
  if (mode === 'held') {
    return {
      mode,
      botJob,
      heading: `You have control of ${bot.name}’s browser`,
      detail: `${bot.name} is paused until you hand control back.`,
    };
  }
  return {
    mode,
    botJob,
    heading:
      botComputer?.state === 'starting'
        ? `${bot.name} is starting its computer`
        : `${bot.name} is using its computer`,
    detail: still?.line ? `${bot.name} is ${still.line}` : null,
  };
}

function BarIcon({ mode }: { mode: BarMode }) {
  if (mode === 'needs-you') {
    return <Hand className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />;
  }
  if (mode === 'held') {
    return <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-info" aria-hidden />;
  }
  return <Monitor className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />;
}

function BarActions({
  mode,
  busy,
  canHandBack,
  canDismiss,
  onWatch,
  onTakeOver,
  onHandBack,
  onDismiss,
  onHide,
  onSetupComputer,
}: {
  mode: BarMode;
  busy: BusyState;
  canHandBack: boolean;
  canDismiss: boolean;
  onWatch: () => void;
  onTakeOver: () => void;
  onHandBack: () => void;
  onDismiss: () => void;
  onHide: (() => void) | null;
  onSetupComputer: () => void;
}) {
  if (mode === 'no-computer') {
    return (
      <>
        <Button variant="outline" size="sm" onClick={onSetupComputer}>
          Set up computer
        </Button>
        <HideButton onHide={onHide} />
      </>
    );
  }
  if (mode === 'needs-you') {
    return (
      <>
        {canDismiss && (
          <Button variant="ghost" size="sm" onClick={onDismiss} disabled={busy !== null}>
            {busy === 'dismiss' ? (
              <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <X className="mr-1 h-3.5 w-3.5" aria-hidden />
            )}
            Dismiss
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={onWatch} disabled={busy !== null}>
          <Eye className="mr-1.5 h-3.5 w-3.5" aria-hidden />
          Watch
        </Button>
        <Button size="sm" onClick={onTakeOver} disabled={busy !== null}>
          {busy === 'takeover' ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />
          ) : (
            <Hand className="mr-1.5 h-3.5 w-3.5" aria-hidden />
          )}
          {busy === 'takeover' ? 'Taking control…' : 'Take control'}
        </Button>
        <HideButton onHide={onHide} />
      </>
    );
  }
  if (mode === 'held') {
    return (
      <>
        <Button variant="outline" size="sm" onClick={onWatch} disabled={busy !== null}>
          <Eye className="mr-1.5 h-3.5 w-3.5" aria-hidden />
          Open screen
        </Button>
        {canHandBack && (
          <Button size="sm" onClick={onHandBack} disabled={busy !== null}>
            {busy === 'handback' ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <Undo2 className="mr-1.5 h-3.5 w-3.5" aria-hidden />
            )}
            {busy === 'handback' ? 'Handing back…' : 'Hand back'}
          </Button>
        )}
        <HideButton onHide={onHide} />
      </>
    );
  }
  return (
    <>
      <Button variant="outline" size="sm" onClick={onWatch}>
        <Eye className="mr-1.5 h-3.5 w-3.5" aria-hidden />
        Watch live
      </Button>
      <HideButton onHide={onHide} />
    </>
  );
}

const SURFACE: Record<BarMode, string> = {
  'needs-you': 'border-amber-500/40 bg-amber-500/10',
  held: 'border-info/40 bg-info/10',
  working: 'border-border bg-card',
  'no-computer': 'border-border bg-card',
};

function useComputerBarActions(chatId: string | null, botJob: CloudJob | null) {
  const panel = usePanelRoute();
  const { refresh } = useWorkspace();
  const [busy, setBusy] = useState<BusyState>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const openComputer = () => {
    setProblem(null);
    panel.open('computer');
  };

  const takeOver = async () => {
    setProblem(null);
    if (!chatId || !botJob) {
      panel.open('computer');
      return;
    }
    setBusy('takeover');
    try {
      await takeOverBotComputer(chatId, { jobId: botJob.id });
      await refresh(chatId);
      panel.open('computer');
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not take control of the browser.');
      panel.open('computer');
    } finally {
      setBusy(null);
    }
  };

  const handBack = async () => {
    if (!chatId || !botJob) return;
    setProblem(null);
    setBusy('handback');
    try {
      await handBackBotComputer(chatId, { jobId: botJob.id });
      await refresh(chatId);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not hand control back.');
    } finally {
      setBusy(null);
    }
  };

  const dismiss = async () => {
    if (!chatId || !botJob) return;
    setProblem(null);
    setBusy('dismiss');
    try {
      await dismissTakeoverBotComputer(chatId, { jobId: botJob.id });
      await refresh(chatId);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not dismiss the takeover prompt.');
    } finally {
      setBusy(null);
    }
  };

  return { busy, problem, openComputer, takeOver, handBack, dismiss };
}

function HideButton({ onHide }: { onHide: (() => void) | null }) {
  if (!onHide) return null;
  return (
    <IconTip label="Hide">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Hide computer banner"
        className="ml-auto pointer-coarse:size-11 sm:ml-0"
        onClick={onHide}
      >
        <X className="size-3.5" strokeWidth={1.75} aria-hidden />
      </Button>
    </IconTip>
  );
}

function useHiddenBar(info: ReturnType<typeof describeBar>) {
  const [mode, setMode] = useState<BarMode | null>(null);
  const hideable = info && (info.mode === 'working' || !info.botJob) ? info.mode : null;
  if (mode && mode !== hideable) setMode(null);
  return {
    hidden: hideable !== null && mode === hideable,
    hide: hideable ? () => setMode(hideable) : null,
  };
}

export function BotComputerBar({
  bot,
  chatId,
  state,
}: {
  bot: Bot;
  chatId: string | null;
  state: WorkspaceState;
}) {
  const info = describeBar(bot, chatId, state);
  const actions = useComputerBarActions(chatId, info?.botJob ?? null);
  const settings = useSettingsNavigation();
  const hiding = useHiddenBar(info);
  if (!info || hiding.hidden) return null;

  return (
    <div className="mx-auto mb-2 w-full max-w-[720px] shrink-0 px-4 sm:px-6">
      <Card
        variant="outline"
        size="none"
        data-bot-computer-bar={info.mode}
        role={info.mode === 'needs-you' ? 'alert' : 'status'}
        className={cn(
          'gap-2.5 px-3.5 py-2.5 text-sm transition-colors sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3',
          SURFACE[info.mode],
        )}
      >
        <div className="flex min-w-0 items-center gap-2.5 sm:min-w-[14rem] sm:flex-1">
          <BarIcon mode={info.mode} />
          <div className="min-w-0 flex-1">
            <p className="break-words font-medium text-foreground">{info.heading}</p>
            {info.detail && (
              <p className="break-words text-xs text-muted-foreground">{info.detail}</p>
            )}
            {actions.busy && (
              <p className="text-xs text-muted-foreground">
                {actions.busy === 'takeover'
                  ? 'Preparing the browser for takeover…'
                  : actions.busy === 'dismiss'
                    ? 'Dismissing prompt…'
                    : 'Handing control back…'}
              </p>
            )}
            {actions.problem && <p className="text-xs text-destructive">{actions.problem}</p>}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
          <BarActions
            mode={info.mode}
            busy={actions.busy}
            canHandBack={Boolean(chatId && info.botJob)}
            canDismiss={Boolean(chatId && info.botJob)}
            onWatch={actions.openComputer}
            onTakeOver={() => void actions.takeOver()}
            onHandBack={() => void actions.handBack()}
            onDismiss={() => void actions.dismiss()}
            onHide={hiding.hide}
            onSetupComputer={() => settings.open('computers')}
          />
        </div>
      </Card>
    </div>
  );
}
