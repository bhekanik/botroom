import { resourcePath, type DraftFile } from '@/data';
import { FileText, X } from 'lucide-react';
import { AnimatePresence, domAnimation, LazyMotion, useIsPresent } from 'motion/react';
import * as m from 'motion/react-m';
import type { ReactNode } from 'react';
import { prefersReducedMotion } from '@/decision-cards';
import { cn } from '@/lib';
import { Button } from '@/components/ui/button';

function FileTile({ children }: { children: ReactNode }) {
  const present = useIsPresent();
  const reduced = prefersReducedMotion();
  const hidden = reduced ? { opacity: 0 } : { opacity: 0, y: 6 };
  return (
    <m.li
      initial={hidden}
      animate={{ opacity: 1, y: 0 }}
      exit={hidden}
      inert={!present}
      transition={{ duration: reduced ? 0.08 : 0.14, ease: [0.2, 0.8, 0.2, 1] }}
      className="flex min-h-14 max-w-72 items-center gap-2.5 rounded-[10px] border border-border bg-background p-1.5"
    >
      {children}
    </m.li>
  );
}

export function Attachments({
  files,
  chatId,
  context,
  onRemove,
  onRetry,
}: {
  files: readonly DraftFile[];
  chatId: string | null;
  context: string | null;
  onRemove: (item: DraftFile) => Promise<void>;
  onRetry: (item: DraftFile) => void;
}) {
  void context;
  return (
    <ul
      aria-label="Attachments for this message"
      aria-live="polite"
      className="flex flex-wrap gap-2 px-3 pt-3"
    >
      <LazyMotion features={domAnimation}>
        <AnimatePresence initial={false}>
          {files.map((item) => {
            const image =
              ['image/png', 'image/jpeg'].includes(item.mime) &&
              ['ready', 'linked'].includes(item.status) &&
              chatId;
            const status =
              item.status === 'uploading'
                ? 'Uploading…'
                : item.status === 'error'
                  ? item.problem || 'Upload failed'
                  : item.truncated
                    ? 'Truncated to 16k characters'
                    : item.status === 'ready' || item.status === 'linked'
                      ? 'Ready'
                      : item.status;
            return (
              <FileTile key={item.id}>
                {image ? (
                  <img
                    src={resourcePath('attachment', item.id)}
                    alt={`Preview of ${item.name}`}
                    className="size-10 rounded-[6px] object-cover"
                  />
                ) : (
                  <span className="flex size-10 items-center justify-center rounded-[6px] bg-accent">
                    <FileText className="size-4 text-muted-foreground" strokeWidth={1.75} />
                  </span>
                )}
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm text-foreground">{item.name}</span>
                  <span
                    className={cn(
                      'text-xs',
                      item.status === 'error'
                        ? 'line-clamp-2 text-destructive'
                        : 'truncate text-muted-foreground',
                    )}
                  >
                    {item.removing ? 'Removing…' : status}
                  </span>
                </span>
                {item.status === 'error' && (
                  <Button
                    onClick={() => onRetry(item)}
                    disabled={item.removing}
                    variant="ghost"
                    size="sm"
                    className="text-xs text-foreground pointer-coarse:min-h-11"
                  >
                    Retry
                  </Button>
                )}
                <Button
                  onClick={() => void onRemove(item)}
                  disabled={item.removing}
                  aria-busy={item.removing || undefined}
                  aria-label={
                    item.status === 'uploading'
                      ? `Cancel upload of ${item.name}`
                      : `Remove and delete ${item.name}`
                  }
                  variant="ghost"
                  size="icon-sm"
                  className="pointer-coarse:size-11"
                >
                  <X className="size-3.5" strokeWidth={1.75} />
                </Button>
              </FileTile>
            );
          })}
        </AnimatePresence>
      </LazyMotion>
    </ul>
  );
}
