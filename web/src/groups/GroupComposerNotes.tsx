import { X } from 'lucide-react';
import { Face } from '@/workspace-context';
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
    <div role="alert" className="send-problem mb-2 px-2 text-sm text-destructive">
      <p>{problem}</p>
      {onEdit && (
        <Button onClick={onEdit} variant="link" className="min-h-11 font-normal">
          Edit message
        </Button>
      )}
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
            className="flex h-7 max-w-full items-center gap-1.5 rounded-full bg-accent pr-1 pl-1 text-sm text-foreground pointer-coarse:h-11 pointer-coarse:pr-0 pointer-coarse:pl-2"
          >
            <Face botId={id} size={20} decorative />
            <span className="truncate font-medium">{name(id)}</span>
            <Button
              aria-label={`Stop asking ${name(id)}`}
              disabled={disabled}
              onClick={() => onRemove(id)}
              variant="ghost"
              size="icon-xs"
              className="size-5 rounded-full hover:bg-background pointer-coarse:size-11"
            >
              <X className="size-3" strokeWidth={2} />
            </Button>
          </span>
        ))
      ) : (
        <span className="flex min-h-7 items-center text-sm text-muted-foreground pointer-coarse:min-h-11">
          People only · type @ to ask a bot
        </span>
      )}
    </Item>
  );
}
