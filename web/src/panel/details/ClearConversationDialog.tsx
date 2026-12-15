import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Download } from 'lucide-react';
import { errorMessage, newRequestId, clearConversation, type Bot } from '@/data';
import { emptyTranscript } from '@/transcript';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { downloadBotCopy } from './bot-copy';
import { useOnEntry } from './use-on-entry';

type Copy = { state: 'idle' | 'saving' | 'saved'; name?: string; problem?: string };
type Attempt = { operationId: string; problem: string; copy: Copy };

const blankAttempt = (operationId: string): Attempt => ({
  operationId,
  problem: '',
  copy: { state: 'idle' },
});

const GOES = [
  'Every message and reply in the conversation',
  'The files you attached, and computer files you did not save to the Library',
  'Questions and approvals still waiting here',
];
const STAYS = [
  'The bot, what it remembers and knows, its schedules, its work and its computer',
  'Files and pages in the Library, and every picture the bot made',
  'What it cost',
];

export function ClearConversationDialog({
  bot,
  open,
  onOpenChange,
}: {
  bot: Bot;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(() => blankAttempt(''));
  const { operationId, problem, copy } = attempt;
  const setProblem = (next: string) => setAttempt((current) => ({ ...current, problem: next }));
  const setCopy = (next: Copy) => setAttempt((current) => ({ ...current, copy: next }));
  const queryClient = useQueryClient();

  useOnEntry(open ? 'open' : null, () => setAttempt(blankAttempt(newRequestId())));

  const download = async () => {
    setCopy({ state: 'saving' });
    try {
      setCopy({ state: 'saved', name: await downloadBotCopy(bot.id) });
    } catch (error) {
      setCopy({ state: 'idle', problem: errorMessage(error) });
    }
  };
  const clear = async () => {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try {
      const cleared = await clearConversation(bot.id, operationId);
      onOpenChange(false);
      if (cleared.chatId) emptyTranscript(queryClient, cleared.chatId);
      await queryClient.invalidateQueries();
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(value) => {
        if (!busy) onOpenChange(value);
      }}
    >
      <AlertDialogContent className="data-[size=default]:sm:max-w-md">
        <AlertDialogHeader className="place-items-start text-left">
          <AlertDialogTitle className="text-xl font-semibold">{`Clear the conversation with “${bot.name}”?`}</AlertDialogTitle>
          <AlertDialogDescription>{`${bot.name} stays, and the conversation starts empty. This removes, for good:`}</AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="-mt-2 flex list-disc flex-col gap-1 pl-5 text-sm">
          {GOES.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <p className="text-sm text-muted-foreground">This stays:</p>
        <ul className="-mt-2 flex list-disc flex-col gap-1 pl-5 text-sm text-muted-foreground">
          {STAYS.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <p className="text-sm text-muted-foreground">
          Group chats and anyone else’s conversation with this bot are not touched.
        </p>

        <div className="flex flex-col gap-2 rounded-lg bg-muted/50 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
          <span className="min-w-0 text-sm text-muted-foreground">
            {copy.state === 'saved'
              ? `Copy saved as ${copy.name}.`
              : 'A file of the conversation and what it knows. You can skip this.'}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-full sm:w-auto"
            disabled={busy || copy.state === 'saving'}
            onClick={() => void download()}
          >
            {copy.state === 'saved' ? (
              <Check aria-hidden data-icon="inline-start" />
            ) : (
              <Download aria-hidden data-icon="inline-start" />
            )}
            {copy.state === 'saving'
              ? 'Downloading…'
              : copy.state === 'saved'
                ? 'Download again'
                : 'Download a copy first'}
          </Button>
        </div>
        {copy.problem && (
          <p role="alert" className="-mt-2 text-sm text-destructive">
            {copy.problem}
          </p>
        )}
        {problem && (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        )}

        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            type="button"
            variant="destructive"
            disabled={busy}
            onClick={() => void clear()}
          >
            {busy ? 'Clearing…' : 'Clear conversation'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
