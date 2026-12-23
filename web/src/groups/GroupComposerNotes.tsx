import { X } from 'lucide-react';
import { Face } from '@/workspace-context';
import type { GroupMessageQuote } from '../../../contracts/generated/api-types.generated.ts';
import { Button } from '@/components/ui/button';
import { Item } from '@/components/ui/item';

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
        <Button onClick={onEdit} variant="link" className="min-h-11 font-normal">
          Edit message
        </Button>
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
      <Button
        aria-label="Cancel reply"
        disabled={disabled}
        onClick={onCancel}
        variant="ghost"
        size="icon"
        className="size-11"
      >
        <X className="size-4" />
      </Button>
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
    <Item className="min-h-10 flex-wrap gap-2 px-3 pt-2.5 pb-0" aria-live="polite">
      <span className="text-sm text-muted-foreground">To</span>
      {to.length ? (
        to.map((id) => (
          <span
            key={id}
            className="flex h-7 items-center gap-1.5 rounded-full bg-accent pr-1 pl-1 text-sm text-foreground"
          >
            <Face botId={id} size={20} decorative />
            <span className="font-medium">{name(id)}</span>
            <Button
              aria-label={`Stop asking ${name(id)}`}
              disabled={disabled}
              onClick={() => onRemove(id)}
              variant="ghost"
              size="icon-xs"
              className="size-5 rounded-full hover:bg-background"
            >
              <X className="size-3" strokeWidth={2} />
            </Button>
          </span>
        ))
      ) : (
        <span className="h-7 text-sm leading-7 text-muted-foreground">
          People only · type @ to ask a bot
        </span>
      )}
    </Item>
  );
}
