import { useEffect, useRef, useState, type RefObject } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  dismissTakeoverBotComputer,
  handBackBotComputer,
  panelSnapshot,
  stillOf,
  takeOverBotComputer,
  type Bot,
  type CloudJob,
  type WorkspaceState,
} from '@/data';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { cn } from '@/lib';
import { ownsBot } from '@/sharing';
import { useWorkspace } from '@/workspace-context';
import { ControlSheet, ReleaseDialog, TakeOverDialog, type Control } from './CloudComputerControls';
import { ComputerStageDock } from './ComputerStageDock';
import { StageHeader, StageViewport } from './ComputerStageFrame';
import { botActionsKey, closeComputerStage, useComputerStage } from './computer-stage-store';
import { useCloudComputer } from './use-cloud-computer';

function useStageFullscreen(stageRef: RefObject<HTMLDivElement | null>) {
  const [fullscreen, setFullscreen] = useState(false);
  const [pseudoFullscreen, setPseudoFullscreen] = useState(false);
  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === stageRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, [stageRef]);
  const exit = () => {
    if (document.fullscreenElement === stageRef.current)
      void document.exitFullscreen?.().catch(() => {});
    setPseudoFullscreen(false);
  };
  const toggle = async () => {
    const el = stageRef.current;
    if (document.fullscreenElement === el) {
      exit();
      return;
    }
    if (el?.requestFullscreen) {
      try {
        await el.requestFullscreen();
        return;
      } catch {}
    }
    setPseudoFullscreen((prev) => !prev);
  };
  return { expanded: fullscreen || pseudoFullscreen, exit, toggle };
}

function useStageControlActions({
  bot,
  chatId,
  botJob,
  note,
  clearNote,
}: {
  bot: Bot;
  chatId: string;
  botJob: CloudJob | null;
  note: string;
  clearNote: () => void;
}) {
  const queryClient = useQueryClient();
  const { refresh } = useWorkspace();
  const [transitioning, setTransitioning] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const sync = async () => {
    await Promise.allSettled([
      refresh(chatId),
      queryClient.invalidateQueries({ queryKey: botActionsKey(bot.id) }),
    ]);
  };

  const runAction = async (label: string, fallback: string, fn: () => Promise<void>) => {
    setProblem(null);
    setTransitioning(label);
    try {
      await fn();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : fallback);
    } finally {
      setTransitioning(null);
    }
  };

  const directTakeControl = () =>
    botJob
      ? runAction(
          `Preparing ${bot.name}’s browser for your control…`,
          'Could not take control of the browser.',
          async () => {
            await takeOverBotComputer(chatId, { jobId: botJob.id });
            await sync();
          },
        )
      : Promise.resolve();

  const handBack = () =>
    botJob
      ? runAction(`Returning control to ${bot.name}…`, 'Could not hand control back.', async () => {
          const trimmed = note.trim();
          await handBackBotComputer(chatId, {
            jobId: botJob.id,
            ...(trimmed ? { note: trimmed } : {}),
          });
          clearNote();
          await sync();
          closeComputerStage();
        })
      : Promise.resolve();

  const dismissNeeds = () =>
    botJob
      ? runAction('Dismissing takeover prompt…', 'Could not dismiss the prompt.', async () => {
          await dismissTakeoverBotComputer(chatId, { jobId: botJob.id });
          await sync();
        })
      : Promise.resolve();

  return { transitioning, problem, directTakeControl, handBack, dismissNeeds };
}

function stageStatusLabel({
  botName,
  held,
  live,
  needsYou,
  starting,
  activeJob,
}: {
  botName: string;
  held: boolean;
  live: boolean;
  needsYou: boolean;
  starting: boolean;
  activeJob: boolean;
}) {
  if (held) return 'You have control';
  if (live) return 'Your session';
  if (needsYou) return `${botName} needs you in its browser`;
  if (starting && !activeJob) return `${botName} is starting its computer…`;
  if (activeJob) return `${botName} is working · live`;
  return `${botName}’s computer`;
}

function deriveStageView(
  bot: Bot,
  state: WorkspaceState,
  cloud: NonNullable<ReturnType<typeof panelSnapshot>['cloud']>,
  session: ReturnType<typeof useCloudComputer>,
) {
  const botComputer = panelSnapshot(state).botComputers.get(bot.id);
  const still = stillOf(cloud, bot.id);
  const { botJob, held, leased, live, watching } = session;
  const needsYou = Boolean(!held && (botJob?.needsYou || botComputer?.needsYou));
  const activeJob = live ?? watching;
  const activeMode: 'watch' | 'control' = live || held ? 'control' : 'watch';
  return {
    controlled: leased ?? (held ? botJob : null),
    needsYou,
    needsReason: botJob?.needsReason || botComputer?.needsReason || null,
    needsHost: botJob?.needsHost || botComputer?.needsHost || null,
    controlExpiresAt: botJob?.controlExpiresAt ?? botComputer?.controlExpiresAt,
    starting: botComputer?.state === 'starting',
    stillLine: still?.line ?? null,
    activeJob,
    activeMode,
    isOwner: ownsBot(state, bot),
    statusLabel: stageStatusLabel({
      botName: bot.name,
      held,
      live: Boolean(live),
      needsYou,
      starting: botComputer?.state === 'starting',
      activeJob: Boolean(activeJob),
    }),
  };
}

function StageDialogs({
  bot,
  chatId,
  session,
  controlled,
  confirmTakeOver,
  confirmRelease,
  control,
  onConfirmTakeOverChange,
  onConfirmReleaseChange,
  onCloseControl,
  onCloseStage,
}: {
  bot: Bot;
  chatId: string;
  session: ReturnType<typeof useCloudComputer>;
  controlled: CloudJob | null;
  confirmTakeOver: boolean;
  confirmRelease: boolean;
  control: Control;
  onConfirmTakeOverChange: (open: boolean) => void;
  onConfirmReleaseChange: (open: boolean) => void;
  onCloseControl: () => void;
  onCloseStage: () => void;
}) {
  const { botJob, held, leased } = session;
  return (
    <>
      {botJob && !held && (
        <TakeOverDialog
          chatId={chatId}
          botId={bot.id}
          botName={bot.name}
          job={botJob}
          open={confirmTakeOver}
          onOpenChange={onConfirmTakeOverChange}
        />
      )}
      {leased && (
        <ReleaseDialog
          chatId={chatId}
          job={leased}
          open={confirmRelease}
          onOpenChange={onConfirmReleaseChange}
          onReleased={() => {
            session.released();
            onCloseStage();
          }}
        />
      )}
      {controlled && (
        <ControlSheet
          mode={control}
          onClose={onCloseControl}
          run={(body) => session.act(body, controlled)}
        />
      )}
    </>
  );
}

export function ComputerStage({
  bot,
  chatId,
  state,
}: {
  bot: Bot;
  chatId: string | null;
  state: WorkspaceState;
}) {
  const stage = useComputerStage();
  const snap = panelSnapshot(state);
  const open = Boolean(stage && chatId && stage.botId === bot.id && stage.chatId === chatId);
  useEffect(() => {
    if (stage && (stage.botId !== bot.id || stage.chatId !== chatId)) closeComputerStage();
  }, [bot.id, chatId, stage]);
  if (!open || !chatId || !snap.cloud) return null;
  return <ComputerStageModal bot={bot} chatId={chatId} state={state} cloud={snap.cloud} />;
}

function ComputerStageModal({
  bot,
  chatId,
  state,
  cloud,
}: {
  bot: Bot;
  chatId: string;
  state: WorkspaceState;
  cloud: NonNullable<ReturnType<typeof panelSnapshot>['cloud']>;
}) {
  const session = useCloudComputer(chatId, cloud);
  const view = deriveStageView(bot, state, cloud, session);
  const stageRef = useRef<HTMLDivElement>(null);
  const screen = useStageFullscreen(stageRef);

  const [control, setControl] = useState<Control>(null);
  const [confirmTakeOver, setConfirmTakeOver] = useState(false);
  const [confirmRelease, setConfirmRelease] = useState(false);
  const [showActivity, setShowActivity] = useState(false);
  const [note, setNote] = useState('');

  const controls = useStageControlActions({
    bot,
    chatId,
    botJob: session.botJob,
    note,
    clearNote: () => setNote(''),
  });

  const busy = controls.transitioning !== null || session.action.busy;
  const close = () => {
    screen.exit();
    closeComputerStage();
  };

  return (
    <Dialog open onOpenChange={(next) => !next && !busy && close()}>
      <DialogContent
        showCloseButton={false}
        aria-label={`${bot.name}’s computer workspace`}
        className={cn(
          'flex flex-col gap-0 overflow-hidden p-0',
          screen.expanded
            ? 'fixed inset-0 top-0 left-0 h-[100dvh] w-[100vw] max-w-none translate-x-0 translate-y-0 rounded-none sm:max-w-none'
            : 'h-[100dvh] w-[100vw] max-w-none rounded-none sm:h-[min(92dvh,860px)] sm:w-[min(96vw,1180px)] sm:max-w-[1180px] sm:rounded-[16px]',
        )}
      >
        <div
          ref={stageRef}
          data-computer-stage
          className="flex min-h-0 flex-1 flex-col bg-background text-foreground"
        >
          <StageHeader
            botName={bot.name}
            statusLabel={view.statusLabel}
            held={session.held || Boolean(session.live)}
            needsYou={view.needsYou}
            needsHost={view.needsHost}
            live={Boolean(view.activeJob)}
            stillLine={view.stillLine}
            controlExpiresAt={view.controlExpiresAt}
            canSeeActivity={view.isOwner}
            showActivity={showActivity}
            expanded={screen.expanded}
            busy={busy}
            onToggleActivity={() => setShowActivity((prev) => !prev)}
            onToggleFullscreen={() => void screen.toggle()}
            onClose={close}
          />
          {view.needsYou && view.needsReason && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-foreground"
            >
              <p className="min-w-0 flex-1 break-words">{view.needsReason}</p>
            </div>
          )}
          <StageViewport
            bot={bot}
            chatId={chatId}
            activeJob={view.activeJob}
            activeMode={view.activeMode}
            starting={view.starting}
            transitioning={controls.transitioning}
            showActivity={showActivity && view.isOwner}
          />
          <ComputerStageDock
            bot={bot}
            held={session.held}
            leased={session.leased}
            botJob={session.botJob}
            needsYou={view.needsYou}
            busy={busy}
            note={note}
            problem={controls.problem}
            actionProblem={session.action.problem}
            onNoteChange={setNote}
            onControl={setControl}
            onHandBack={() => void controls.handBack()}
            onRelease={() => setConfirmRelease(true)}
            onDismiss={() => void controls.dismissNeeds()}
            onTakeControl={() => {
              if (view.needsYou) void controls.directTakeControl();
              else setConfirmTakeOver(true);
            }}
          />
        </div>
        <StageDialogs
          bot={bot}
          chatId={chatId}
          session={session}
          controlled={view.controlled}
          confirmTakeOver={confirmTakeOver}
          confirmRelease={confirmRelease}
          control={control}
          onConfirmTakeOverChange={setConfirmTakeOver}
          onConfirmReleaseChange={setConfirmRelease}
          onCloseControl={() => setControl(null)}
          onCloseStage={close}
        />
      </DialogContent>
    </Dialog>
  );
}
