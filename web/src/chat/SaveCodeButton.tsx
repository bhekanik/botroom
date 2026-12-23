import { FilePlus2 } from 'lucide-react';
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip';
import { libraryFileName, type EntryId } from '@/transcript';
import { useMessageActions } from './use-message-actions';
import { Button } from '@/components/ui/button';

export function SaveCodeButton({
  code,
  language,
  entryId,
  label,
}: {
  code: string;
  language: string | null;
  entryId: EntryId;
  label: string;
}) {
  const api = useMessageActions();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            aria-label={label}
            aria-busy={api.pending.library || undefined}
            onClick={() => {
              if (!api.pending.library)
                void api.saveToLibrary(entryId, code, libraryFileName({ kind: 'code', language }));
            }}
            variant="ghost"
            size="icon-sm"
            className="aria-busy:opacity-60"
          >
            <FilePlus2 aria-hidden className="size-3.5" strokeWidth={1.75} />
          </Button>
        }
      />
      <TooltipContent>Save to Library</TooltipContent>
    </Tooltip>
  );
}
