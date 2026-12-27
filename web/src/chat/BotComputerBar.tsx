import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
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
import { Button } from '@/components/ui/button';
import { cn } from '@/lib';
import {
  botActionsKey,
  ComputerStage,
  ControlCountdown,
  openComputerStage,
  TakeOverDialog,
  useComputerStage,
} from '@/panel';
import { usePanelRoute, useSettingsNavigation } from '@/routes';
import { useWorkspace } from '@/workspace-context';

type BarMode = 'needs-you' | 'held' | 'own' | 'working' | 'no-computer';
type BusyState = 'takeover' | 'handback' | 'dismiss' | null;

function describeBar(bot: Bot, chatId: string | null, state: WorkspaceState) {
  const snap = panelSnapshot(state);
  const botComputer = snap.botComputers.get(bot.id);
  const botJob =
    snap.cloud?.jobs.find(
      (job) => !job.owner && (job.state === 'leased' || job.state === 'waiting_controller'),
    ) ?? null;
  const ownJob = snap.cloud?.jobs.find((job) => job.owner && job.state === 'leased') ?? null;
  const active =
    botJob !== null ||
    ownJob !== null ||
    botComputer?.state === 'running' ||
    botComputer?.state === 'starting';
  if (!active) {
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
        ownJob: null,
        needsHost: null,
        controlExpiresAt: null,
        heading: `${bot.name} is waiting for a computer`,
        detail:
          'No computer is connected yet. Connect a computer or enable bot computers in Settings.',
      };
    }
    return null;
  }

  const held = botJob?.heldByYou === true || (!ownJob && botComputer?.controlledBy === 'you');
  const hasPendingCredential = Boolean(
    chatId &&
    state.credentialRequests?.some((card) => card.chatId === chatId && card.status === 'pending'),
  );
  const needsYou =
    !held &&
    !ownJob &&
    !hasPendingCredential &&
    (botJob?.needsYou === true || botComputer?.needsYou === true);
  const mode: BarMode = needsYou ? 'needs-you' : held ? 'held' : ownJob ? 'own' : 'working';
  const reason = botJob?.needsReason || botComputer?.needsReason || null;
  const needsHost = botJob?.needsHost || botComputer?.needsHost || null;
  const controlExpiresAt = botJob?.controlExpiresAt ?? botComputer?.controlExpiresAt ?? null;
  const still = stillOf(snap.cloud, bot.id);

  if (mode === 'needs-you') {
    return {
      mode,
      botJob,
      ownJob,
      needsHost,
      controlExpiresAt,
      heading: `${bot.name} needs you in its browser`,
      detail: reason || 'Complete the verification or sign-in, then tap Hand back.',
    };
  }
  if (mode === 'held') {
    return {
      mode,
      botJob,
      ownJob,
      needsHost,
      controlExpiresAt,
      heading: `You have control of ${bot.name}’s browser`,
      detail: `${bot.name} is paused until you hand control back.`,
    };
  }
  if (mode === 'own') {
    return {
      mode,
      botJob,
      ownJob,
      needsHost,
      controlExpiresAt: null,
      heading: `Your session on ${bot.name}’s computer`,
      detail: 'Open the screen to work directly, or release it when done.',
    };
  }
  return {
    mode,
    botJob,
    ownJob,
    needsHost,
    controlExpiresAt,
    heading:
      botComputer?.state === 'starting'
        ? `${bot.name} is starting its computer`
        : `${bot.name} is using its computer`,
    detail: still?.line ? `${bot.name} is ${still.line}` : null,
  };
}

function BarIcon({ mode }: { mode: BarMode }) {
  if (mode === 'needs-you')
    return <Hand className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />;
  if (mode === 'held' || mode === 'own')
    return <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-info" aria-hidden />;
  if (mode === 'working')
    return <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-500" aria-hidden />;
  return <Monitor className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />;
}

function NeedsYouBarActions({
  busy,
  hasBotJob,
  onWatch,
  onTakeOver,
  onDismiss,
}: {
  busy: BusyState;
  hasBotJob: boolean;
  onWatch: () => void;
  onTakeOver: () => void;
  onDismiss: () => void;
}) {
  return (
    <>
      {hasBotJob && (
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
      <Button size="sm" onClick={hasBotJob ? onTakeOver : onWatch} disabled={busy !== null}>
        {busy === 'takeover' ? (
          <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />
        ) : (
          <Hand className="mr-1.5 h-3.5 w-3.5" aria-hidden />
        )}
        {hasBotJob ? (busy === 'takeover' ? 'Taking control…' : 'Take control') : 'Open computer'}
      </Button>
    </>
  );
}

function BarActions(props: {
  mode: BarMode;
  busy: BusyState;
  stageOpen: boolean;
  hasBotJob: boolean;
  onWatch: () => void;
  onTakeOver: () => void;
  onConfirmTakeOver: () => void;
  onHandBack: () => void;
  onDismiss: () => void;
  onSetupComputer: () => void;
}) {
  const { mode, busy, stageOpen, hasBotJob, onWatch, onHandBack, onConfirmTakeOver } = props;
  if (mode === 'no-computer')
    return (
      <Button variant="outline" size="sm" onClick={props.onSetupComputer}>
        Set up computer
      </Button>
    );
  if (mode === 'needs-you')
    return (
      <NeedsYouBarActions
        busy={busy}
        hasBotJob={hasBotJob}
        onWatch={onWatch}
        onTakeOver={props.onTakeOver}
        onDismiss={props.onDismiss}
      />
    );
  if (mode === 'held')
    return (
      <>
        {!stageOpen && (
          <Button variant="outline" size="sm" onClick={onWatch} disabled={busy !== null}>
            <Eye className="mr-1.5 h-3.5 w-3.5" aria-hidden />
            Open screen
          </Button>
        )}
        {hasBotJob && (
          <Button size="sm" onClick={onHandBack} disabled={busy !== null}>
            {busy === 'handback' ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden />
            ) : (
              <Undo2 className="mr-1.5 h-3.5 w-3.5" aria-hidden />
            )}
            {busy === 'handback' ? 'Handing back…' : 'Hand back'}
          </Button>
        )}
      </>
    );
  if (mode === 'own')
    return !stageOpen ? (
      <Button variant="outline" size="sm" onClick={onWatch} disabled={busy !== null}>
        <Eye className="mr-1.5 h-3.5 w-3.5" aria-hidden />
        Open screen
      </Button>
    ) : null;
  return (
    <>
      {!stageOpen && (
        <Button variant="outline" size="sm" onClick={onWatch} disabled={busy !== null}>
          <Eye className="mr-1.5 h-3.5 w-3.5" aria-hidden />
          Watch live
        </Button>
      )}
      {hasBotJob && (
        <Button variant="ghost" size="sm" onClick={onConfirmTakeOver} disabled={busy !== null}>
          <Hand className="mr-1.5 h-3.5 w-3.5" aria-hidden />
          Take control
        </Button>
      )}
    </>
  );
}

const SURFACE: Record<BarMode, string> = {
  'needs-you': 'border-amber-500/40 bg-amber-500/10',
  held: 'border-info/40 bg-info/10',
  own: 'border-info/40 bg-info/10',
  working: 'border-border bg-card',
  'no-computer': 'border-border bg-card',
};

function useComputerBarActions(
  botId: string,
  chatId: string | null,
  botJob: CloudJob | null,
  ownJob: CloudJob | null,
) {
  const panel = usePanelRoute();
  const queryClient = useQueryClient();
  const { refresh } = useWorkspace();
  const [busy, setBusy] = useState<BusyState>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const openScreen = () => {
    setProblem(null);
    const viewable = botJob?.view || ownJob?.view;
    if (chatId && viewable) openComputerStage(botId, chatId);
    else panel.open('computer');
  };

  const sync = async (targetChatId: string) => {
    await Promise.allSettled([
      refresh(targetChatId),
      queryClient.invalidateQueries({ queryKey: botActionsKey(botId) }),
    ]);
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
      await sync(chatId);
      if (botJob.view) openComputerStage(botId, chatId);
      else panel.open('computer');
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not take control of the browser.');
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
      await sync(chatId);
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
      await sync(chatId);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Could not dismiss the takeover prompt.');
    } finally {
      setBusy(null);
    }
  };

  return { busy, problem, openScreen, takeOver, handBack, dismiss };
}

function busyCopy(busy: BusyState): string | null {
  if (busy === 'takeover') return 'Stopping background tasks and opening the screen…';
  if (busy === 'dismiss') return 'Dismissing prompt…';
  if (busy === 'handback') return 'Handing control back…';
  return null;
}

function BarStatusText({
  info,
  busy,
  problem,
}: {
  info: NonNullable<ReturnType<typeof describeBar>>;
  busy: BusyState;
  problem: string | null;
}) {
  const statusLine = busyCopy(busy);
  return (
    <div className="min-w-0 flex-1">
      <div role="status" aria-live="polite" className="flex flex-wrap items-center gap-2">
        <p className="break-words font-medium text-foreground">{info.heading}</p>
        {info.mode === 'needs-you' && info.needsHost && (
          <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">
            {info.needsHost}
          </span>
        )}
        {info.mode === 'held' && <ControlCountdown expiresAt={info.controlExpiresAt} />}
      </div>
      {info.detail && <p className="break-words text-xs text-muted-foreground">{info.detail}</p>}
      {statusLine && (
        <p role="status" aria-live="polite" className="text-xs text-muted-foreground">
          {statusLine}
        </p>
      )}
      {problem && (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
    </div>
  );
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
  const actions = useComputerBarActions(bot.id, chatId, info?.botJob ?? null, info?.ownJob ?? null);
  const settings = useSettingsNavigation();
  const stage = useComputerStage();
  const [confirmTakeOver, setConfirmTakeOver] = useState(false);
  const hasCloud = Boolean(panelSnapshot(state).cloud);
  const stageOpen = Boolean(
    hasCloud && stage && chatId && stage.botId === bot.id && stage.chatId === chatId,
  );

  return (
    <>
      <ComputerStage bot={bot} chatId={chatId} state={state} />
      {info && (
        <div
          role="region"
          aria-label={`${bot.name}’s computer`}
          className="mx-auto mt-1 mb-2 w-full max-w-[720px] shrink-0 px-4 sm:px-6"
        >
          <div
            data-bot-computer-bar={info.mode}
            className={cn(
              'flex flex-col gap-2.5 rounded-[14px] border px-3.5 py-2.5 text-sm transition-colors sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3',
              SURFACE[info.mode],
            )}
          >
            <div className="flex min-w-0 items-center gap-2.5 sm:min-w-[14rem] sm:flex-1">
              <BarIcon mode={info.mode} />
              <BarStatusText info={info} busy={actions.busy} problem={actions.problem} />
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
              <BarActions
                mode={info.mode}
                busy={actions.busy}
                stageOpen={stageOpen}
                hasBotJob={Boolean(chatId && info.botJob)}
                onWatch={actions.openScreen}
                onTakeOver={() => void actions.takeOver()}
                onConfirmTakeOver={() => setConfirmTakeOver(true)}
                onHandBack={() => void actions.handBack()}
                onDismiss={() => void actions.dismiss()}
                onSetupComputer={() => settings.open('computers')}
              />
            </div>
          </div>
          {chatId && info.botJob && info.mode === 'working' && (
            <TakeOverDialog
              chatId={chatId}
              botId={bot.id}
              botName={bot.name}
              job={info.botJob}
              open={confirmTakeOver}
              onOpenChange={setConfirmTakeOver}
              onTakenOver={() => {
                if (info.botJob?.view) openComputerStage(bot.id, chatId);
              }}
            />
          )}
        </div>
      )}
    </>
  );
}
