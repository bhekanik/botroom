import { Keyboard, RefreshCw, SquareTerminal, Type } from 'lucide-react';
import { handBackBotComputer, type Bot, type CloudJob } from '@/data';
import { Button } from '@/components/ui/button';
import { useWorkspace } from '@/workspace-context';
import type { Control } from './CloudComputerControls';
import { LiveScreen } from './LiveScreen';
import type { CloudComputerSession } from './use-cloud-computer';

type ScreenProps = {
  bot: Bot;
  chatId: string;
  session: CloudComputerSession;
  onControl: (control: Control) => void;
  onTakeOver: () => void;
  onRelease: () => void;
};

export function CloudScreen(props: ScreenProps) {
  const { bot, chatId, session, onControl, onRelease } = props;
  const { watching, botJob, leased, live, mine } = session;
  if (watching) return <BotScreen {...props} job={watching} />;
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
        />
        <div className="flex flex-wrap gap-1">
          <ShellButton onControl={onControl} />
          <ReleaseButton onRelease={onRelease} />
        </div>
        <p className="text-xs text-muted-foreground">
          Click and type on the screen. Never type passwords here.
        </p>
      </>
    );
  if (leased) return <StillControl {...props} />;
  return <NoScreen session={session} mine={mine} />;
}

function ControlDot() {
  return <span aria-hidden className="size-2 shrink-0 rounded-full bg-foreground/70" />;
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

function ShellButton({ onControl }: { onControl: (control: Control) => void }) {
  return (
    <Button variant="ghost" size="sm" onClick={() => onControl('shell')}>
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

function BotScreen({
  bot,
  chatId,
  session,
  job,
  onControl,
  onTakeOver,
}: ScreenProps & { job: CloudJob }) {
  const { refresh } = useWorkspace();
  const { held, action } = session;
  const handBack = () =>
    void action.run(async () => {
      await handBackBotComputer(chatId, { jobId: job.id });
      await refresh();
    });
  return (
    <>
      <LiveScreen
        key={`${job.id}:${held ? 'control' : 'watch'}`}
        chatId={chatId}
        jobId={job.id}
        mode={held ? 'control' : 'watch'}
        botName={bot.name}
        label={
          held
            ? 'You have control'
            : job.needsYou
              ? 'Needs you at the keyboard'
              : `${bot.name} is working · live`
        }
        lead={held ? <ControlDot /> : <LiveDot needsYou={job.needsYou} />}
        action={
          held ? (
            <Button variant="outline" size="sm" disabled={action.busy} onClick={handBack}>
              {action.busy ? 'Handing back…' : 'Hand back'}
            </Button>
          ) : (
            <Button variant="outline" size="sm" onClick={onTakeOver}>
              Take over
            </Button>
          )
        }
      />
      {!held && job.needsYou && job.needsReason && (
        <p className="text-xs text-muted-foreground">{job.needsReason}</p>
      )}
      {held && (
        <>
          <div className="flex flex-wrap gap-1">
            <ShellButton onControl={onControl} />
          </div>
          <p className="text-xs text-muted-foreground">
            {bot.name} is waiting while you have control. Click and type on the screen. Never type
            passwords here.
          </p>
        </>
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
  const { held, action } = session;
  const handBack = () =>
    void action.run(async () => {
      await handBackBotComputer(chatId, { jobId: job.id });
      await refresh();
    });
  return (
    <>
      <div className="flex items-center gap-2.5">
        {held ? <ControlDot /> : <LiveDot needsYou={job.needsYou} />}
        <p className="min-w-0 flex-1 truncate text-sm font-medium">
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
          <Button variant="outline" size="sm" onClick={onTakeOver}>
            Take over
          </Button>
        )}
      </div>
      {!held && job.needsYou && job.needsReason && (
        <p className="text-xs text-muted-foreground">{job.needsReason}</p>
      )}
      {held && (
        <>
          <div className="flex flex-wrap gap-1">
            <ShellButton onControl={onControl} />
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
  const { action, shown, screenshot, click } = session;
  return (
    <>
      <div className="flex items-center gap-2">
        <ControlDot />
        <p className="min-w-0 flex-1 text-sm">You have control</p>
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
          <Button
            tabIndex={-1}
            onClick={click}
            variant="bare"
            className="block w-full cursor-crosshair"
          >
            <img
              src={shown.src}
              alt={`${bot.name}’s cloud computer. Click to click there.`}
              className="block aspect-[4/3] w-full object-contain"
            />
          </Button>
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
        <ShellButton onControl={onControl} />
        <ReleaseButton onRelease={onRelease} />
      </div>
      <p className="text-xs text-muted-foreground">
        Click the screenshot to click there. Never type passwords here.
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
