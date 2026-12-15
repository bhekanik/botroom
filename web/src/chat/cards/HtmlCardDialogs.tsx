import { useRef } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { CardFrame } from './CardFrame';
import type { FrameMessage } from './html-card-frame';
import { useFrameMessages } from './use-frame-messages';

export function FullScreenCard({
  open,
  onOpenChange,
  src,
  title,
  onMessage,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  src: string | null;
  title: string;
  onMessage: (message: FrameMessage) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  useFrameMessages(frame, open, onMessage);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[calc(100dvh-2rem)] max-w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(1100px,calc(100%-4rem))]">
        <div className="flex h-12 shrink-0 items-center border-b border-border pr-12 pl-5">
          <DialogTitle className="truncate text-base font-semibold">{title}</DialogTitle>
          <DialogDescription className="sr-only">
            A card the bot made. It runs on its own, with no access to Botroom or the internet.
          </DialogDescription>
        </div>
        {src && open && (
          <CardFrame src={src} title={title} frameRef={frame} className="min-h-0 flex-1" />
        )}
      </DialogContent>
    </Dialog>
  );
}

export function CardSource({
  open,
  onOpenChange,
  title,
  html,
  onCopy,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  html: string;
  onCopy: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[760px]">
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border pr-12 pl-5">
          <DialogTitle className="min-w-0 flex-1 truncate text-base font-semibold">
            Source · {title}
          </DialogTitle>
          <button
            type="button"
            onClick={onCopy}
            className="h-8 shrink-0 rounded-[8px] border border-input px-3 text-sm font-medium text-foreground transition-colors duration-[120ms] hover:bg-accent"
          >
            Copy HTML
          </button>
        </div>
        <DialogDescription className="sr-only">The card’s HTML as plain text.</DialogDescription>
        <pre className="m-0 min-h-0 flex-1 overflow-auto p-5 font-mono text-[12.5px] leading-5 whitespace-pre-wrap text-foreground/90 [overflow-wrap:anywhere]">
          <code>{html}</code>
        </pre>
      </DialogContent>
    </Dialog>
  );
}
