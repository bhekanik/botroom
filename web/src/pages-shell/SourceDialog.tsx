import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { FieldError } from '@/components/ui/field';

export type Source = { text: string } | { problem: string } | 'loading' | null;

export function SourceDialog({
  source,
  title,
  onClose,
}: {
  source: Source;
  title: string;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={source !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[760px]">
        <div className="flex h-12 shrink-0 items-center border-b border-border pr-12 pl-5">
          <DialogTitle className="min-w-0 truncate text-base font-semibold">
            Source · {title}
          </DialogTitle>
        </div>
        <DialogDescription className="sr-only">
          The page’s main file as plain text.
        </DialogDescription>
        {source === 'loading' && (
          <p role="status" className="p-5 text-sm text-muted-foreground">
            Loading the source…
          </p>
        )}
        {source && source !== 'loading' && 'problem' in source && (
          <FieldError className="p-5">{source.problem}</FieldError>
        )}
        {source && source !== 'loading' && 'text' in source && (
          <pre className="m-0 min-h-0 flex-1 overflow-auto p-5 font-mono text-[12.5px] leading-5 whitespace-pre-wrap text-foreground/90 [overflow-wrap:anywhere]">
            <code>{source.text}</code>
          </pre>
        )}
      </DialogContent>
    </Dialog>
  );
}
