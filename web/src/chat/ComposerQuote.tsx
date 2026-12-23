import { X } from 'lucide-react';
import type { ComposerFiles } from '@/data';
import { Button } from '@/components/ui/button';

type Quote = NonNullable<ReturnType<ComposerFiles['draft']>['replyTo']>;

export function ComposerQuote({
  replyTo,
  botName,
  onCancel,
}: {
  replyTo: Quote;
  botName: string;
  onCancel: () => void;
}) {
  return (
    <div
      className="mx-2 mt-2 flex items-center gap-2 rounded-xl bg-accent px-3 py-2"
      data-reply-draft
    >
      <div className="min-w-0 flex-1 border-l-2 border-primary pl-2.5 text-left text-xs">
        <p className="font-medium">Replying to {replyTo.role === 'user' ? 'you' : botName}</p>
        <p className="truncate text-muted-foreground">{replyTo.text}</p>
      </div>
      <Button
        aria-label="Cancel reply"
        onClick={onCancel}
        variant="ghost"
        size="icon-lg"
        className="rounded-full hover:bg-background"
      >
        <X aria-hidden className="size-4" />
      </Button>
    </div>
  );
}
