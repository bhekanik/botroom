import { useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Check, Download } from 'lucide-react';
import { errorMessage, deleteBot, type Bot } from '@/data';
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
import { Input } from '@/components/ui/input';
import { downloadBotCopy } from './bot-copy';
import { useOnEntry } from './use-on-entry';
import { Label } from '@/components/ui/label';
import { FieldError } from '@/components/ui/field';

const LOST = [
  'Its conversation and memory',
  'Its schedules and saved work',
  'Its computers and their files, on every machine',
];

export function DeleteBotDialog({
  bot,
  open,
  onOpenChange,
}: {
  bot: Bot;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [copy, setCopy] = useState<{
    state: 'idle' | 'saving' | 'saved';
    name?: string;
    problem?: string;
  }>({ state: 'idle' });
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const formId = useId();
  const fieldId = useId();

  useOnEntry(open ? 'open' : null, () => {
    setConfirm('');
    setProblem('');
    setCopy({ state: 'idle' });
  });

  const download = async () => {
    setCopy({ state: 'saving' });
    try {
      setCopy({ state: 'saved', name: await downloadBotCopy(bot.id) });
    } catch (error) {
      setCopy({ state: 'idle', problem: errorMessage(error) });
    }
  };
  const remove = async () => {
    if (busy || confirm.trim() !== bot.name) return;
    setBusy(true);
    setProblem('');
    try {
      await deleteBot(bot.id, confirm.trim());
      onOpenChange(false);
      await navigate({ to: '/' });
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
          <AlertDialogTitle className="text-xl font-semibold">{`Delete “${bot.name}”?`}</AlertDialogTitle>
          <AlertDialogDescription>This removes, for good:</AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="-mt-2 flex list-disc flex-col gap-1 pl-5 text-sm">
          {LOST.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <p className="text-sm text-muted-foreground">What it cost stays in your usage history.</p>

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
        {copy.problem && <FieldError className="-mt-2">{copy.problem}</FieldError>}

        <form
          id={formId}
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void remove();
          }}
        >
          <Label htmlFor={fieldId} className="block font-normal">
            Type <strong className="font-medium">{bot.name}</strong> to delete it.
          </Label>
          <Input
            id={fieldId}
            value={confirm}
            disabled={busy}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder={bot.name}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? `${fieldId}-problem` : undefined}
            onChange={(event) => setConfirm(event.target.value)}
          />
          {problem && (
            <p id={`${fieldId}-problem`} role="alert" className="text-sm text-destructive">
              {problem}
            </p>
          )}
        </form>

        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            type="submit"
            form={formId}
            variant="destructive"
            disabled={busy || confirm.trim() !== bot.name}
          >
            {busy ? 'Deleting…' : 'Delete bot'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
