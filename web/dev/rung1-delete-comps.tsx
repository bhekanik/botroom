import '../src/lib/zod-config';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Check, Download } from 'lucide-react';

import { BotFace } from '../src/faces/BotFace';
import type { FaceSpec } from '../src/faces/face-spec';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../src/components/ui/alert-dialog';
import { Button } from '../src/components/ui/button';
import { Input } from '../src/components/ui/input';
import { Group, Row } from '../src/forms';
import { Section } from '../src/panel/rows';
import '../src/index.css';

const params = new URLSearchParams(location.search);
type State = 'empty' | 'typed' | 'deleting' | 'failure';
const state =
  (['empty', 'typed', 'deleting', 'failure'] as const).find((s) => s === params.get('state')) ??
  'empty';
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.classList.toggle('dark', theme === 'dark');

const BOT = 'Butler';
const FACE: FaceSpec = { v: 1, body: 'squircle', color: 'red', eyes: 'pill', eyeScale: 1 };

const LOST = [
  'Its conversation and memory',
  'Its schedules and saved work',
  'Its computers and their files, on every machine',
];

function DeleteDialogComp({ initial }: { initial: State }) {
  const [open, setOpen] = useState(true);
  const [confirm, setConfirm] = useState(
    initial === 'typed' || initial === 'deleting' || initial === 'failure' ? BOT : '',
  );
  const [saved, setSaved] = useState(initial !== 'empty');
  const [busy, setBusy] = useState(initial === 'deleting');
  const problem =
    initial === 'failure' && confirm.trim() === BOT && !busy
      ? 'Couldn’t delete Butler. Nothing was removed. Try again in a moment.'
      : '';

  useEffect(() => {
    if (!busy || initial === 'deleting') return;
    const id = window.setTimeout(() => {
      setBusy(false);
      setOpen(false);
    }, 1500);
    return () => window.clearTimeout(id);
  }, [busy, initial]);

  return (
    <>
      <main className="mx-auto flex min-h-dvh w-full max-w-[380px] flex-col gap-6 p-4 pt-10">
        <div className="flex flex-col items-center gap-2 text-center">
          <BotFace face={FACE} state="idle" size={72} label={`${BOT}, idle`} />
          <h1 className="text-lg font-medium">{BOT}</h1>
        </div>
        <Section title="Danger">
          <Group>
            <Row
              label="Delete this bot"
              help="Removes it, its conversations, schedules and saved work. Cannot be undone."
              onClick={() => {
                setConfirm('');
                setSaved(false);
                setOpen(true);
              }}
            />
          </Group>
        </Section>
      </main>

      <AlertDialog
        open={open}
        onOpenChange={(value) => {
          if (!busy) setOpen(value);
        }}
      >
        <AlertDialogContent className="data-[size=default]:sm:max-w-md">
          <AlertDialogHeader className="place-items-start text-left">
            <AlertDialogTitle>{`Delete “${BOT}”?`}</AlertDialogTitle>
            <AlertDialogDescription>This removes, for good:</AlertDialogDescription>
          </AlertDialogHeader>
          <ul className="-mt-2 flex list-disc flex-col gap-1 pl-5 text-sm">
            {LOST.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <p className="text-sm text-muted-foreground">What it cost stays in your usage history.</p>

          <div className="flex items-center justify-between gap-3 rounded-lg bg-muted/50 px-3 py-2.5">
            <span className="min-w-0 text-sm text-muted-foreground">
              {saved
                ? 'Copy saved as Butler.md.'
                : 'A file of the conversation and what it knows. You can skip this.'}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => setSaved(true)}
            >
              {saved ? (
                <Check aria-hidden data-icon="inline-start" />
              ) : (
                <Download aria-hidden data-icon="inline-start" />
              )}
              {saved ? 'Download again' : 'Download a copy first'}
            </Button>
          </div>

          <div className="flex flex-col gap-2">
            <label htmlFor="comp-delete-name" className="text-sm">
              Type <strong className="font-medium">{BOT}</strong> to delete it.
            </label>
            <Input
              id="comp-delete-name"
              value={confirm}
              disabled={busy}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              placeholder={BOT}
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? 'comp-delete-problem' : undefined}
              onChange={(event) => setConfirm(event.target.value)}
            />
            {problem && (
              <p id="comp-delete-problem" role="alert" className="text-sm text-destructive">
                {problem}
              </p>
            )}
          </div>

          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              className="border-destructive/50"
              disabled={busy || confirm.trim() !== BOT}
              onClick={(event) => {
                event.preventDefault();
                setBusy(true);
              }}
            >
              {busy ? 'Deleting…' : 'Delete bot'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <DeleteDialogComp initial={state} />
  </StrictMode>,
);
