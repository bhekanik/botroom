import { Hand, Keyboard, Loader2, SquareTerminal, Type, Undo2 } from 'lucide-react';
import type { Bot, CloudJob } from '@/data';
import { Button } from '@/components/ui/button';
import type { Control } from './CloudComputerControls';

function QuickControlButtons({
  busy,
  onControl,
}: {
  busy: boolean;
  onControl: (control: Control) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={busy}
        onClick={() => onControl('type')}
      >
        <Type className="mr-1 size-3.5" aria-hidden />
        Type
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={busy}
        onClick={() => onControl('press')}
      >
        <Keyboard className="mr-1 size-3.5" aria-hidden />
        Keys
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={busy}
        onClick={() => onControl('shell')}
      >
        <SquareTerminal className="mr-1 size-3.5" aria-hidden />
        Shell
      </Button>
    </div>
  );
}

function HeldDock({
  botName,
  busy,
  note,
  onNoteChange,
  onControl,
  onHandBack,
}: {
  botName: string;
  busy: boolean;
  note: string;
  onNoteChange: (next: string) => void;
  onControl: (control: Control) => void;
  onHandBack: () => void;
}) {
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onHandBack();
      }}
      className="flex flex-col gap-2"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <QuickControlButtons busy={busy} onControl={onControl} />
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <input
            type="text"
            value={note}
            onChange={(event) => onNoteChange(event.target.value)}
            maxLength={500}
            disabled={busy}
            aria-label={`Optional note for ${botName} when handing back`}
            placeholder={`Optional note for ${botName} (e.g. signed in, continue)…`}
            className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2.5 text-xs text-foreground placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          />
          <Button type="submit" size="sm" disabled={busy}>
            {busy ? (
              <Loader2 className="mr-1.5 size-3.5 animate-spin" aria-hidden />
            ) : (
              <Undo2 className="mr-1.5 size-3.5" aria-hidden />
            )}
            {busy ? 'Handing back…' : 'Hand back'}
          </Button>
        </div>
      </div>
      <p className="text-[11px] text-muted-foreground">
        Click and type directly on the screen. Your input stays on this computer and isn’t sent to
        the model.
      </p>
    </form>
  );
}

function WatchingDock({
  botName,
  needsYou,
  busy,
  onDismiss,
  onTakeControl,
}: {
  botName: string;
  needsYou: boolean;
  busy: boolean;
  onDismiss: () => void;
  onTakeControl: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="min-w-0 flex-1 text-xs text-muted-foreground">
        {needsYou
          ? 'Take control to sign in or finish the check, then tap Hand back.'
          : `Watching ${botName} work live. Take control any time to step in.`}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {needsYou && (
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onDismiss}>
            Dismiss
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant={needsYou ? 'default' : 'outline'}
          disabled={busy}
          onClick={onTakeControl}
        >
          <Hand className="mr-1.5 size-3.5" aria-hidden />
          Take control
        </Button>
      </div>
    </div>
  );
}

export function ComputerStageDock({
  bot,
  held,
  leased,
  botJob,
  needsYou,
  busy,
  note,
  problem,
  actionProblem,
  onNoteChange,
  onControl,
  onHandBack,
  onRelease,
  onDismiss,
  onTakeControl,
}: {
  bot: Bot;
  held: boolean;
  leased: CloudJob | null;
  botJob: CloudJob | null;
  needsYou: boolean;
  busy: boolean;
  note: string;
  problem: string | null;
  actionProblem: string;
  onNoteChange: (next: string) => void;
  onControl: (control: Control) => void;
  onHandBack: () => void;
  onRelease: () => void;
  onDismiss: () => void;
  onTakeControl: () => void;
}) {
  return (
    <footer className="flex flex-col gap-2 border-t border-border/80 bg-card/95 px-3.5 py-2.5 sm:px-4">
      {problem && (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
      {actionProblem && (
        <p role="alert" className="text-xs text-destructive">
          {actionProblem}
        </p>
      )}
      {held && botJob ? (
        <HeldDock
          botName={bot.name}
          busy={busy}
          note={note}
          onNoteChange={onNoteChange}
          onControl={onControl}
          onHandBack={onHandBack}
        />
      ) : leased ? (
        <div className="flex flex-wrap items-center gap-2">
          <QuickControlButtons busy={busy} onControl={onControl} />
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="ml-auto"
            disabled={busy}
            onClick={onRelease}
          >
            Release & pause
          </Button>
        </div>
      ) : botJob ? (
        <WatchingDock
          botName={bot.name}
          needsYou={needsYou}
          busy={busy}
          onDismiss={onDismiss}
          onTakeControl={onTakeControl}
        />
      ) : null}
    </footer>
  );
}
