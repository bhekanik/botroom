import { useState } from 'react';
import {
  ArrowUpRight,
  Check,
  Circle,
  CircleAlert,
  CircleDashed,
  CircleSlash,
  Clock,
} from 'lucide-react';
import { DELEGATION_SAFETY_STOP, type Step, type StepState } from '@/transcript';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { useSettingsNavigation } from '@/routes';

const expandedSteps = new Set<string>();

function stateIcon(status: StepState) {
  if (status === 'Done' || status === 'Applied' || status === 'Answered' || status === 'Scheduled')
    return <Check className="size-3.5 text-muted-foreground" strokeWidth={2} />;
  if (status === 'Failed / inspect' || status === 'Unsupported / setup needed')
    return <CircleAlert className="size-3.5 text-destructive" strokeWidth={1.75} />;
  if (status === 'Needs approval' || status === 'Needs your answer')
    return <Circle className="size-3 fill-foreground text-foreground" strokeWidth={1.75} />;
  if (
    status === 'Cancelled' ||
    status === 'Denied' ||
    status === 'Expired / changed' ||
    status === 'Paused'
  )
    return <CircleSlash className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
  if (status === 'Pending')
    return <Clock className="size-3.5 text-muted-foreground" strokeWidth={1.75} />;
  return <CircleDashed className="size-3.5 text-foreground" strokeWidth={1.75} />;
}

function pretty(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? '';
  } catch {
    return String(value);
  }
}
function prettyOutput(output: string): string {
  try {
    return JSON.stringify(JSON.parse(output), null, 2);
  } catch {
    return output;
  }
}

export function StepRow({
  step,
  onOpenChat,
  onOpenNote,
}: {
  step: Step;
  onOpenChat: (chatId: string) => void;
  onOpenNote: (noteId: string) => void;
}) {
  const [, force] = useState(0);
  const open = expandedSteps.has(step.id);
  const toggle = () => {
    if (open) expandedSteps.delete(step.id);
    else expandedSteps.add(step.id);
    force((n) => n + 1);
  };
  return (
    <li className="py-0.5">
      <div className="flex min-h-7 items-center gap-2 text-sm">
        <span aria-hidden className="flex size-4 shrink-0 items-center justify-center">
          {stateIcon(step.status)}
        </span>
        <span className="min-w-0 truncate text-foreground/90">{step.label}</span>
        {step.name === 'web_search' ? (
          step.search?.chip && (
            <span className="shrink-0 text-xs text-muted-foreground">{step.search.chip}</span>
          )
        ) : (
          <span className="shrink-0 text-xs text-muted-foreground">{step.status}</span>
        )}
        {step.search?.status === 'over_cap' &&
          (step.search.reason === 'budget' || step.search.reason === 'overall') && <UsageLink />}
        {step.childChatId && (
          <button
            type="button"
            onClick={() => onOpenChat(step.childChatId!)}
            className="ml-1 flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            Open chat
            <ArrowUpRight aria-hidden className="size-3" strokeWidth={1.75} />
          </button>
        )}
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          className="ml-auto shrink-0 rounded px-1 text-xs text-muted-foreground hover:text-foreground"
        >
          {open ? 'Hide details' : 'Technical details'}
        </button>
      </div>
      {step.saved && (
        <button
          type="button"
          onClick={() => onOpenNote(step.saved!.id)}
          className="mb-1 ml-6 flex max-w-full items-center gap-0.5 text-sm text-foreground/90 underline-offset-4 hover:underline"
        >
          <span className="truncate">Open “{step.saved.title || 'Untitled note'}”</span>
          <ArrowUpRight aria-hidden className="size-3 shrink-0" strokeWidth={1.75} />
        </button>
      )}
      <StepNotes step={step} />
      {open && (
        <pre className="mt-1 mb-2 max-h-80 overflow-auto rounded-[10px] border border-border bg-card px-3 py-2 font-mono text-[13px] leading-5 whitespace-pre-wrap break-words text-muted-foreground">
          {pretty(step.args)}
          {step.output ? `\n\n${prettyOutput(step.output)}` : ''}
        </pre>
      )}
    </li>
  );
}

function StepNotes({ step }: { step: Step }) {
  return (
    <>
      {step.limitReached && (
        <div
          data-delegation-limit
          className="mt-0.5 mb-1 ml-6 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted-foreground"
        >
          <span>{DELEGATION_SAFETY_STOP}</span>
        </div>
      )}
      {step.search &&
        (step.search.status === 'provider_error' || step.search.status === 'unavailable') &&
        step.search.message && (
          <p data-step-note className="ml-6 -mt-0.5 mb-0.5 text-xs text-muted-foreground">
            {step.search.message}
          </p>
        )}
      {step.note && (
        <p
          data-step-note
          className="ml-6 -mt-0.5 mb-0.5 truncate text-xs text-muted-foreground"
          title={step.note}
        >
          {step.note}
        </p>
      )}
    </>
  );
}

function UsageLink() {
  const nav = useSettingsNavigation();
  return (
    <button
      type="button"
      onClick={() => nav.open('usage')}
      className="shrink-0 text-xs text-foreground underline underline-offset-3 hover:text-foreground/80"
    >
      Usage
    </button>
  );
}

export function Thumbnail({ image }: { image: { data: string; mimeType: string } }) {
  const [open, setOpen] = useState(false);
  const src = `data:${image.mimeType};base64,${image.data}`;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open screenshot"
        className="overflow-hidden rounded-[10px] border border-border transition-opacity duration-[120ms] hover:opacity-90"
      >
        <img src={src} alt="Screenshot from a tool" className="h-auto w-[320px] max-w-full" />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-[min(1100px,calc(100%-2rem))] p-2 sm:max-w-[min(1100px,calc(100%-2rem))]">
          <DialogTitle className="sr-only">Screenshot</DialogTitle>
          <img src={src} alt="Screenshot from a tool" className="h-auto w-full rounded-[10px]" />
        </DialogContent>
      </Dialog>
    </>
  );
}
