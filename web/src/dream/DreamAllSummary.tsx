import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { DreamAllResults } from './DreamAllResults';
import { setSummaryOpen, useDreamAll, useOpenReport, useSummaryOpen } from './dream-all';

export function DreamAllSummary() {
  const open = useSummaryOpen();
  const { run } = useDreamAll();
  const openReport = useOpenReport();
  return (
    <Dialog open={open && !!run} onOpenChange={setSummaryOpen}>
      <DialogContent className="max-h-[85dvh] gap-4 overflow-y-auto sm:max-w-[480px]">
        <DialogTitle>Dream all bots</DialogTitle>
        <DialogDescription className="sr-only">
          What each bot’s dream changed, skipped or failed.
        </DialogDescription>
        {run && (
          <DreamAllResults
            run={run}
            onOpenReport={(botId, chatId) => {
              setSummaryOpen(false);
              openReport(botId, chatId);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
