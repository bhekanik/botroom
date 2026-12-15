import { X } from 'lucide-react';
import { Face } from '@/workspace-context';
import type { GroupMessageQuote } from '../../../contracts/generated/api-types.generated.ts';

export function GroupSendProblem({
  problem,
  onEdit,
}: {
  problem: string;
  onEdit: (() => void) | null;
}) {
  if (!problem) return null;
  return (
    <div role="alert" className="mb-2 px-2 text-sm text-destructive">
      <p>{problem}</p>
      {onEdit && (
        <button type="button" onClick={onEdit} className="min-h-11 underline">
          Edit message
        </button>
      )}
    </div>
  );
}

export function GroupReplyQuote({
  quote,
  disabled,
  onCancel,
}: {
  quote: GroupMessageQuote;
  disabled: boolean;
  onCancel: () => void;
}) {
  return (
    <div className="mx-3 mt-3 flex items-start border-l-2 border-primary pl-2.5 text-xs leading-5">
      <div className="min-w-0 flex-1">
        <p className="font-medium">
          Replying to {quote.authorName ?? (quote.role === 'assistant' ? 'A bot' : 'You')}
        </p>
        <p className="line-clamp-2 text-muted-foreground">{quote.text}</p>
      </div>
      <button
        type="button"
        aria-label="Cancel reply"
        disabled={disabled}
        onClick={onCancel}
        className="flex size-11 shrink-0 items-center justify-center text-muted-foreground disabled:opacity-40"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}

export function GroupRecipients({
  to,
  bots,
  disabled,
  onRemove,
}: {
  to: string[];
  bots: { id: string; name: string }[];
  disabled: boolean;
  onRemove: (id: string) => void;
}) {
  const name = (id: string) => bots.find((bot) => bot.id === id)?.name ?? 'A bot';
  return (
    <div className="flex min-h-10 flex-wrap items-center gap-2 px-3 pt-2.5" aria-live="polite">
      <span className="text-sm text-muted-foreground">To</span>
      {to.length ? (
        to.map((id) => (
          <span
            key={id}
            className="flex h-7 items-center gap-1.5 rounded-full bg-accent pr-1 pl-1 text-sm text-foreground"
          >
            <Face botId={id} size={20} decorative />
            <span className="font-medium">{name(id)}</span>
            <button
              type="button"
              aria-label={`Stop asking ${name(id)}`}
              disabled={disabled}
              onClick={() => onRemove(id)}
              className="flex size-5 items-center justify-center rounded-full text-muted-foreground transition-colors duration-[120ms] hover:bg-background hover:text-foreground"
            >
              <X className="size-3" strokeWidth={2} />
            </button>
          </span>
        ))
      ) : (
        <span className="h-7 text-sm leading-7 text-muted-foreground">
          People only · type @ to ask a bot
        </span>
      )}
    </div>
  );
}
