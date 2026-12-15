import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, Ellipsis, MessageSquareText, ShieldCheck } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { inputClass } from '@/forms';
import { SEND_COPY } from './send-copy';

export function SendCardMenu({
  bot,
  to,
  onAsk,
  onGrant,
  defaultOpen,
}: {
  bot: string;
  to: string;
  onAsk: () => void;
  onGrant?: () => void;
  defaultOpen?: boolean;
}) {
  return (
    <DropdownMenu {...(defaultOpen ? { defaultOpen } : {})}>
      <DropdownMenuTrigger
        aria-label={SEND_COPY.more}
        data-send-menu
        className="flex size-9 shrink-0 items-center justify-center rounded-[8px] border border-input text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground data-popup-open:bg-accent data-popup-open:text-foreground focus-visible:outline-2 focus-visible:outline-ring sm:size-8"
      >
        <Ellipsis aria-hidden className="size-4" strokeWidth={1.75} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        side="top"
        className="w-auto min-w-64 max-w-[min(22rem,calc(100vw-2rem))]"
      >
        <DropdownMenuItem className="min-h-9 px-2 sm:min-h-8" onClick={onAsk}>
          <MessageSquareText aria-hidden />
          {SEND_COPY.ask(bot)}
        </DropdownMenuItem>
        {onGrant && (
          <DropdownMenuItem className="min-h-9 px-2 sm:min-h-8" onClick={onGrant}>
            <ShieldCheck aria-hidden />
            <span className="min-w-0 break-words">{SEND_COPY.grant(to)}</span>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function AskToChange({
  bot,
  sent,
  initial = '',
  onSubmit,
  onCancel,
}: {
  bot: string;
  sent: boolean;
  initial?: string;
  onSubmit: (note: string) => void;
  onCancel: () => void;
}) {
  const [note, setNote] = useState(initial);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!sent) input.current?.focus({ preventScroll: true });
  }, [sent]);
  if (sent) {
    return (
      <p role="status" data-ask-sent className="flex items-start gap-2 text-sm text-foreground/90">
        <Check
          aria-hidden
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          strokeWidth={2}
        />
        <span>
          Change requested. This email hasn’t been sent. If {bot} changes it, review the new card
          before sending.
        </span>
      </p>
    );
  }
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (note.trim()) onSubmit(note.trim());
  };
  return (
    <form
      onSubmit={submit}
      data-ask-change
      className="flex flex-col gap-2"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onCancel();
        }
      }}
    >
      <label htmlFor="ask-change-note" className="text-sm font-medium text-foreground/90">
        What should {bot} change?
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          ref={input}
          id="ask-change-note"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          maxLength={500}
          autoComplete="off"
          placeholder="For example: leave out my account number"
          className={`${inputClass} text-foreground`}
        />
        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="h-9 flex-1 rounded-[8px] border border-input px-3.5 text-base font-medium transition-colors duration-[120ms] hover:bg-accent sm:h-9 sm:flex-none"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!note.trim()}
            className="h-9 flex-1 rounded-[8px] border border-input px-3.5 text-base font-medium transition-colors duration-[120ms] hover:bg-accent disabled:opacity-50 sm:flex-none"
          >
            Send note
          </button>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        This goes to {bot} as a message. It does not send or change this email.
      </p>
    </form>
  );
}
