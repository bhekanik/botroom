import { FilePlus2 } from 'lucide-react';
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip';
import { libraryFileName, type EntryId } from '@/transcript';
import { useMessageActions } from './use-message-actions';

export function SaveCodeButton({
  code,
  language,
  entryId,
  label,
  className,
}: {
  code: string;
  language: string | null;
  entryId: EntryId;
  label: string;
  className: string;
}) {
  const api = useMessageActions();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            aria-busy={api.pending.library || undefined}
            onClick={() => {
              if (!api.pending.library)
                void api.saveToLibrary(entryId, code, libraryFileName({ kind: 'code', language }));
            }}
            className={className}
          >
            <FilePlus2 aria-hidden className="size-3.5" strokeWidth={1.75} />
          </button>
        }
      />
      <TooltipContent>Save to Library</TooltipContent>
    </Tooltip>
  );
}
