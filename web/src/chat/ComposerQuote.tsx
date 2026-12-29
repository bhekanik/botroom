import { X } from 'lucide-react';
import type { MessageQuote } from '../../../contracts/generated/api-types.generated.ts';
import { Button } from '@/components/ui/button';
import { ComposerExpansion } from '@/components';

export function ComposerQuote({
  replyTo,
  botName,
  disabled,
  onCancel,
}: {
  replyTo: (MessageQuote & { authorName?: string | null }) | null | undefined;
  botName: string;
  disabled?: boolean;
  onCancel: () => void;
}) {
  return (
    <ComposerExpansion>
      {replyTo && (
        <div
          className="mx-2 mt-2 flex items-center gap-2 rounded-xl bg-accent px-3 py-2"
          data-reply-draft
        >
          <div className="min-w-0 flex-1 border-l-2 border-primary pl-2.5 text-left text-xs">
            <p className="truncate font-medium">
              Replying to {replyTo.authorName ?? (replyTo.role === 'user' ? 'you' : botName)}
            </p>
            <p className="truncate text-muted-foreground">{replyTo.text}</p>
          </div>
          <Button
            aria-label="Cancel reply"
            disabled={disabled}
            onClick={onCancel}
            variant="ghost"
            size="icon-lg"
            className="rounded-full hover:bg-background pointer-coarse:size-11"
          >
            <X aria-hidden className="size-4" />
          </Button>
        </div>
      )}
    </ComposerExpansion>
  );
}
