import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowDownUp,
  Keyboard,
  Loader2,
  RefreshCw,
  SquareTerminal,
  Type,
  Undo2,
} from 'lucide-react';
import {
  handBackBotComputer,
  panelSnapshot,
  stillOf,
  type Bot,
  type Cloud,
  type CloudJob,
} from '@/data';
import { Button } from '@/components/ui/button';
import { useWorkspace } from '@/workspace-context';
import type { Control } from './CloudComputerControls';
import { ControlCountdown } from './ControlCountdown';
import { LiveScreen } from './LiveScreen';
import { botActionsKey, openComputerStage, useComputerStage } from './computer-stage-store';
import type { CloudComputerSession } from './use-cloud-computer';

type ScreenProps = {
  bot: Bot;
  chatId: string;
  cloud: Cloud;
  session: CloudComputerSession;
  onControl: (control: Control) => void;
  onTakeOver: () => void;
  onRelease: () => void;
};

export function CloudScreen(props: ScreenProps) {
  const { bot, chatId, session, onControl, onRelease } = props;
  const { watching, botJob, leased, live, mine } = session;
  const { state } = useWorkspace();
  const stage = useComputerStage();
  const stageOpen = Boolean(stage && stage.botId === bot.id && stage.chatId === chatId);
  const botComputer = panelSnapshot(state).botComputers.get(bot.id);
  if (watching) return <BotScreen {...props} job={watching} stageOpen={stageOpen} />;
  if (botJob && !leased) return <BotAway {...props} job={botJob} />;
  if (live)
    return (
      <>
        <LiveScreen
          key={live.id}
          chatId={chatId}
          jobId={live.id}
          mode="control"
          botName={bot.name}
          label="You have control"
          lead={<ControlDot />}
          pausedForStage={stageOpen}
          onExpand={() => openComputerStage(bot.id, chatId)}
        />
        <div className="flex flex-wrap gap-1">
          <ShellButton onControl={onControl} />
          <ReleaseButton onRelease={onRelease} />
        </div>
        <p className="text-xs text-muted-foreground">
          Click and type on the screen. Your input stays on this computer and isn’t sent to the
          model.
        </p>
      </>
    );
  if (leased) return <StillControl {...props} />;
  if (botComputer?.state === 'starting')
    return (
      <div className="flex items-center gap-2.5 text-sm text-muted-foreground" role="status">
        <Loader2 aria-hidden className="size-4 shrink-0 animate-spin" />
        <p className="min-w-0 flex-1">{bot.name} is starting its computer…</p>
      </div>
    );
  return <NoScreen session={session} mine={mine} />;
}

function ControlDot() {
  return <span aria-hidden className="size-2 shrink-0 rounded-full bg-info" />;
}

function LiveDot({ needsYou }: { needsYou?: boolean }) {
  return (
    <span
      aria-hidden
      className={
        needsYou
          ? 'size-2 shrink-0 rounded-full bg-amber-500'
          : 'size-2 shrink-0 rounded-full bg-emerald-500'
      }
    />
  );
}

function ShellButton({
  disabled,
  onControl,
}: {
  disabled?: boolean;
  onControl: (control: Control) => void;
}) {
  return (
    <Button variant="ghost" size="sm" disabled={disabled} onClick={() => onControl('shell')}>
      <SquareTerminal />
      Shell
    </Button>
  );
}

function ReleaseButton({ onRelease }: { onRelease: () => void }) {
  return (
    <Button variant="outline" size="sm" className="ml-auto" onClick={onRelease}>
      Release & pause
    </Button>
  );
}

function HeldPanelControls({
  botName,
  busy,
  expiresAt,
  note,
  onNoteChange,
  onControl,
  onHandBack,
}: {
  botName: string;
  busy: boolean;
  expiresAt: number | null | undefined;
  note: string;
  onNoteChange: (next: string) => void;
  onControl: (control: Control) => void;
  onHandBack: () => void;
}) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => onControl('type')}>
          <Type />
          Type
        </Button>
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => onControl('press')}>
          <Keyboard />
          Keys
        </Button>
        <ShellButton disabled={busy} onControl={onControl} />
        <ControlCountdown expiresAt={expiresAt} />
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onHandBack();
        }}
        className="flex items-center gap-1.5"
      >
        <input
          type="text"
          value={note}
          onChange={(event) => onNoteChange(event.target.value)}
          maxLength={500}
          disabled={busy}
          aria-label={`Optional note for ${botName} when handing back`}
          placeholder={`Optional note for ${botName}…`}
          className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 text-xs text-foreground placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        />
        {note.trim() && (
          <Button type="submit" size="sm" disabled={busy}>
            <Undo2 className="mr-1 size-3.5" aria-hidden />
            Send
          </Button>
        )}
      </form>
      <p className="text-xs text-muted-foreground">
        {botName} is waiting while you have control. Click and type on the screen—your input stays
        on this computer and isn’t sent to the model.
      </p>
    </>
  );
}

function BotScreenSubtext({
  botName,
  held,
  job,
  stillLine,
}: {
  botName: string;
  held: boolean;
  job: CloudJob;
  stillLine: string | null;
}) {
  if (held) return null;
  if (job.needsYou && job.needsReason) {
    return (
      <p className="text-xs text-muted-foreground">
        {job.needsHost ? `${job.needsHost} · ` : ''}
        {job.needsReason}
      </p>
    );
  }
  if (!job.needsYou && stillLine) {
    return (
      <p role="status" className="truncate text-xs text-muted-foreground">
        {botName} is {stillLine}
      </p>
    );
  }
  return null;
}

function BotScreenAction({
  held,
  needsYou,
  busy,
  onHandBack,
  onTakeOver,
}: {
  held: boolean;
  needsYou?: boolean;
  busy: boolean;
  onHandBack: () => void;
  onTakeOver: () => void;
}) {
  if (held) {
    return (
      <Button variant="outline" size="sm" disabled={busy} onClick={onHandBack}>
        {busy ? 'Handing back…' : 'Hand back'}
      </Button>
    );
  }
  return (
    <Button
      variant={needsYou ? 'default' : 'outline'}
      size="sm"
      disabled={busy}
      onClick={onTakeOver}
    >
      Take control
    </Button>
  );
}

function BotScreen({
  bot,
  chatId,
  cloud,
  session,
  job,
  stageOpen,
  onControl,
  onTakeOver,
}: ScreenProps & { job: CloudJob; stageOpen: boolean }) {
  const { refresh } = useWorkspace();
  const queryClient = useQueryClient();
  const { held, action } = session;
  const still = stillOf(cloud, bot.id);
  const [note, setNote] = useState('');
  const handBack = () =>
    void action.run(async () => {
      const trimmed = note.trim();
      await handBackBotComputer(chatId, {
        jobId: job.id,
        ...(trimmed ? { note: trimmed } : {}),
      });
      setNote('');
      await Promise.allSettled([
        refresh(chatId),
        queryClient.invalidateQueries({ queryKey: botActionsKey(bot.id) }),
      ]);
    });
  const label = held
    ? 'You have control'
    : job.needsYou
      ? 'Needs you at the keyboard'
      : `${bot.name} is working · live`;
  return (
    <>
      <LiveScreen
        key={`${job.id}:${held ? 'control' : 'watch'}`}
        chatId={chatId}
        jobId={job.id}
        mode={held ? 'control' : 'watch'}
        botName={bot.name}
        label={label}
        lead={held ? <ControlDot /> : <LiveDot needsYou={job.needsYou} />}
        pausedForStage={stageOpen}
        onExpand={() => openComputerStage(bot.id, chatId)}
        transitioning={action.busy && held ? `Returning control to ${bot.name}…` : null}
        action={
          <BotScreenAction
            held={held}
            needsYou={job.needsYou}
            busy={action.busy}
            onHandBack={handBack}
            onTakeOver={onTakeOver}
          />
        }
      />
      <BotScreenSubtext botName={bot.name} held={held} job={job} stillLine={still?.line ?? null} />
      {held && (
        <HeldPanelControls
          botName={bot.name}
          busy={action.busy}
          expiresAt={job.controlExpiresAt}
          note={note}
          onNoteChange={setNote}
          onControl={onControl}
          onHandBack={handBack}
        />
      )}
    </>
  );
}

function BotAway({
  bot,
  chatId,
  session,
  job,
  onControl,
  onTakeOver,
}: ScreenProps & { job: CloudJob }) {
  const { refresh } = useWorkspace();
  const queryClient = useQueryClient();
  const { held, action } = session;
  const handBack = () =>
    void action.run(async () => {
      await handBackBotComputer(chatId, { jobId: job.id });
      await Promise.allSettled([
        refresh(chatId),
        queryClient.invalidateQueries({ queryKey: botActionsKey(bot.id) }),
      ]);
    });
  return (
    <>
      <div className="flex items-center gap-2.5">
        {held ? <ControlDot /> : <LiveDot needsYou={job.needsYou} />}
        <p role="status" className="min-w-0 flex-1 truncate text-sm font-medium">
          {held
            ? 'You have control'
            : job.needsYou
              ? 'Needs you at the keyboard'
              : `${bot.name} has control`}
        </p>
        {held ? (
          <Button variant="outline" size="sm" disabled={action.busy} onClick={handBack}>
            {action.busy ? 'Handing back…' : 'Hand back'}
          </Button>
        ) : (
          <Button
            variant={job.needsYou ? 'default' : 'outline'}
            size="sm"
            disabled={action.busy}
            onClick={onTakeOver}
          >
            Take control
          </Button>
        )}
      </div>
      {!held && job.needsYou && job.needsReason && (
        <p className="text-xs text-muted-foreground">{job.needsReason}</p>
      )}
      {held && (
        <>
          <div className="flex flex-wrap items-center gap-1">
            <ShellButton onControl={onControl} />
            <ControlCountdown expiresAt={job.controlExpiresAt} />
          </div>
          <p className="text-xs text-muted-foreground">
            {bot.name} is waiting while you have control. Live screen view isn’t available on this
            host.
          </p>
        </>
      )}
    </>
  );
}

function StillControl({ bot, session, onControl, onRelease }: ScreenProps) {
  const { action, shown, screenshot, click, leased, act } = session;
  const scrollDown = () => {
    if (!leased) return;
    void action.run(async () => {
      await act({ type: 'press', keys: ['Page_Down'] }, leased);
      await act({ type: 'screenshot' }, leased);
    });
  };
  return (
    <>
      <div className="flex items-center gap-2">
        <ControlDot />
        <p role="status" className="min-w-0 flex-1 text-sm">
          You have control
        </p>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Refresh screenshot"
          disabled={action.busy}
          onClick={() => void screenshot()}
        >
          <RefreshCw className={action.busy ? 'animate-spin' : ''} />
        </Button>
      </div>
      <div className="overflow-hidden rounded-[10px] bg-background">
        {shown ? (
          <button
            type="button"
            onClick={click}
            className="block w-full cursor-crosshair focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <img
              src={shown.src}
              alt={`${bot.name}’s cloud computer. Click to click there.`}
              className="block aspect-[4/3] w-full object-contain"
            />
          </button>
        ) : (
          <div className="flex aspect-[4/3] items-center justify-center text-sm text-muted-foreground">
            {action.busy ? 'Taking a screenshot…' : 'No screenshot yet'}
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-1">
        <Button variant="ghost" size="sm" onClick={() => onControl('type')}>
          <Type />
          Type
        </Button>
        <Button variant="ghost" size="sm" onClick={() => onControl('press')}>
          <Keyboard />
          Keys
        </Button>
        <Button variant="ghost" size="sm" disabled={action.busy} onClick={scrollDown}>
          <ArrowDownUp />
          Scroll
        </Button>
        <ShellButton onControl={onControl} />
        <ReleaseButton onRelease={onRelease} />
      </div>
      <p className="text-xs text-muted-foreground">
        Click the screenshot to interact. Your input stays on this computer and isn’t sent to the
        model.
      </p>
    </>
  );
}

function NoScreen({ session, mine }: { session: CloudComputerSession; mine: CloudJob | null }) {
  const { action, acquire } = session;
  return (
    <div className="flex items-center gap-3">
      <p className="min-w-0 flex-1 text-sm text-muted-foreground">
        {mine
          ? `Starting a computer · ${mine.state.replaceAll('_', ' ')}`
          : 'No computer running for this chat.'}
      </p>
      <Button variant="outline" disabled={action.busy} onClick={acquire}>
        {mine ? 'Check again' : action.busy ? 'Starting…' : 'Start a computer'}
      </Button>
    </div>
  );
}
