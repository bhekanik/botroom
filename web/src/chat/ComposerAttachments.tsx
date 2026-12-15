import { resourcePath, type DraftFile } from '@/data';
import { FileText, X } from 'lucide-react';
import { cn } from '@/lib';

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
          <li
            key={item.id}
            className="flex h-14 max-w-64 items-center gap-2.5 rounded-[10px] border border-border bg-background py-1.5 pr-1.5 pl-1.5"
          >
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
                  'truncate text-xs',
                  item.status === 'error' ? 'text-destructive' : 'text-muted-foreground',
                )}
              >
                {status}
              </span>
            </span>
            {item.status === 'error' && (
              <button
                type="button"
                onClick={() => onRetry(item)}
                className="h-7 shrink-0 rounded-md px-2 text-xs text-foreground hover:bg-accent"
              >
                Retry
              </button>
            )}
            <button
              type="button"
              onClick={() => void onRemove(item)}
              aria-label={
                item.status === 'uploading'
                  ? `Cancel upload of ${item.name}`
                  : `Remove and delete ${item.name}`
              }
              className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="size-3.5" strokeWidth={1.75} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
