import { useEffectEvent, useLayoutEffect, useRef, useState, type ChangeEvent } from 'react';
import { useOnChange } from '@/lib';
import { forgetNote, restoreKnowledge, saveNote, type Bot, type Note } from '@/data';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components';
import { useWorkspace } from '@/workspace-context';
import { SelectField, Field, inputClass, PanelSheet, Problem, textareaClass } from '@/forms';
import { useBusyAction as useAction } from '@/forms';

const TYPES = [
  { value: 'fact', label: 'Fact' },
  { value: 'concept', label: 'Idea' },
  { value: 'project', label: 'Project' },
  { value: 'synthesis', label: 'Summary' },
];
const CARRIED = [
  'claim',
  'links',
  'eventTime',
  'validFrom',
  'validUntil',
  'confidence',
  'sensitivity',
] as const;

function noteBody(
  note: Note | null,
  edit: { title: string; body: string; type: string; tags: string },
): Record<string, unknown> {
  const carried = note ? Object.fromEntries(CARRIED.map((key) => [key, note[key]])) : {};
  return {
    ...carried,
    title: edit.title,
    body: edit.body,
    type: edit.type,
    tags: edit.tags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean),
  };
}

function noteForm(note: Note | null) {
  return {
    title: note?.title ?? '',
    body: note?.body ?? '',
    type: note?.type || 'fact',
    tags: note?.tags.join(', ') ?? '',
  };
}

function useOpenedNote(open: boolean, chatId: string, note: Note | null) {
  const opened = useRef({ chatId, note });
  const remember = useEffectEvent(() => {
    opened.current = { chatId, note };
  });
  useLayoutEffect(() => {
    if (open) remember();
  }, [open]);
  return opened;
}

export function NoteSheet({
  bot,
  chatId,
  note,
  open,
  onOpenChange,
  onSaved,
}: {
  bot: Bot;
  chatId: string;
  note: Note | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const { refresh, chatId: current } = useWorkspace();
  const save = useAction();
  const [form, setForm] = useState(() => noteForm(note));
  const opened = useOpenedNote(open, chatId, note);
  useOnChange(open, () => {
    if (!open) return;
    setForm(noteForm(note));
    save.setProblem('');
  });
  const submit = async () => {
    const scope = opened.current;
    const ok = await save.run(async () => {
      if (scope.chatId !== current)
        throw new Error('The chat changed. Return to the original chat to save this draft.');
      const n = scope.note;
      await saveNote(scope.chatId, {
        ...(n ? { id: n.id, expectedRevision: n.revision } : {}),
        note: noteBody(n, form),
      });
      return true;
    });
    if (!ok) return;
    onSaved();
    onOpenChange(false);
    await refresh();
  };
  return (
    <PanelSheet
      open={open}
      onOpenChange={(next) => {
        if (!save.busy) onOpenChange(next);
      }}
      title={note ? 'Edit note' : 'New note'}
      description={`A private note for ${bot.name}. Saving a correction makes a shared note private again; sharing needs a new review.`}
      onSubmit={() => void submit()}
      footer={
        <>
          <Button
            type="button"
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={save.busy}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={save.busy || !form.title.trim() || !form.body.trim()}>
            {save.busy ? 'Saving…' : 'Save note'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Title" htmlFor="note-title">
          <input
            id="note-title"
            required
            maxLength={120}
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
            className={inputClass}
          />
        </Field>
        <Field label="Type" htmlFor="note-type">
          <SelectField
            id="note-type"
            label="Type"
            value={form.type}
            options={TYPES}
            onChange={(type) => setForm({ ...form, type })}
          />
        </Field>
        <Field label="Note" htmlFor="note-body">
          <textarea
            id="note-body"
            required
            maxLength={8000}
            rows={7}
            value={form.body}
            onChange={(e) => setForm({ ...form, body: e.target.value })}
            className={textareaClass}
          />
        </Field>
        <Field label="Tags" htmlFor="note-tags" hint="Comma separated; use / for hierarchy.">
          <input
            id="note-tags"
            maxLength={1600}
            value={form.tags}
            onChange={(e) => setForm({ ...form, tags: e.target.value })}
            className={inputClass}
          />
        </Field>
        <Problem>{save.problem}</Problem>
      </div>
    </PanelSheet>
  );
}

export function SupersedeSheet({
  chatId,
  note,
  candidates,
  open,
  onOpenChange,
  onSaved,
}: {
  chatId: string;
  note: Note | null;
  candidates: readonly Note[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const { refresh, chatId: current } = useWorkspace();
  const save = useAction();
  const [replacement, setReplacement] = useState('');
  const opened = useOpenedNote(open, chatId, note);
  useOnChange(open, () => {
    if (!open) return;
    setReplacement('');
    save.setProblem('');
  });
  const options = candidates
    .filter((n) => n.id !== note?.id)
    .map((n) => ({ value: n.id, label: n.title || n.id }));
  const submit = async () => {
    const scope = opened.current;
    const original = scope.note;
    if (!original) return;
    const ok = await save.run(async () => {
      if (scope.chatId !== current)
        throw new Error('Return to the original chat before superseding this note.');
      await forgetNote(scope.chatId, original.id, {
        expectedRevision: original.revision,
        replacement: replacement.trim(),
      });
      return true;
    });
    if (!ok) return;
    onSaved();
    onOpenChange(false);
    await refresh();
  };
  return (
    <PanelSheet
      open={open}
      onOpenChange={(next) => {
        if (!save.busy) onOpenChange(next);
      }}
      title="Supersede note"
      description={`Save the replacement first. “${note?.title ?? ''}” won’t be used in future answers; past transcripts stay.`}
      onSubmit={() => void submit()}
      footer={
        <>
          <Button
            type="button"
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={save.busy}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={save.busy || !replacement.trim()}>
            {save.busy ? 'Superseding…' : 'Supersede'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {options.length > 0 && (
          <Field label="Replacement note" htmlFor="supersede-pick">
            <SelectField
              id="supersede-pick"
              label="Replacement note"
              value={options.some((o) => o.value === replacement) ? replacement : ''}
              options={options}
              onChange={setReplacement}
            />
          </Field>
        )}
        <Field
          label="Replacement note ID"
          htmlFor="supersede-id"
          hint="Or paste the ID of a note not listed."
        >
          <input
            id="supersede-id"
            required
            maxLength={36}
            value={replacement}
            onChange={(e) => setReplacement(e.target.value)}
            className={`${inputClass} font-mono text-sm`}
          />
        </Field>
        <Problem>{save.problem}</Problem>
      </div>
    </PanelSheet>
  );
}

export function RestoreSheet({
  chatId,
  open,
  onOpenChange,
}: {
  chatId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { refresh } = useWorkspace();
  const toast = useToast();
  const save = useAction();
  const [raw, setRaw] = useState('');
  useOnChange(open, () => {
    if (!open) return;
    setRaw('');
    save.setProblem('');
  });
  const readFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    try {
      setRaw(await file.text());
    } catch {
      save.setProblem('Couldn’t read that file.');
    }
  };
  const submit = async () => {
    const result = await save.run(async () => {
      let bundle: unknown;
      try {
        bundle = JSON.parse(raw);
      } catch {
        throw new Error('That isn’t valid export JSON.');
      }
      return restoreKnowledge(chatId, bundle);
    });
    if (result) {
      onOpenChange(false);
      await refresh();
      const count = typeof result.indexed === 'number' ? result.indexed : null;
      toast.show(
        count === 0
          ? 'All notes in that file are already here'
          : count === 1
            ? '1 note restored'
            : count !== null
              ? `${count} notes restored`
              : 'Notes restored',
      );
    }
  };
  return (
    <PanelSheet
      open={open}
      onOpenChange={(next) => {
        if (!save.busy) onOpenChange(next);
      }}
      title="Restore notes"
      description="Paste an export from this same bot. Existing notes are never overwritten."
      onSubmit={() => void submit()}
      footer={
        <>
          <Button
            type="button"
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={save.busy}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={save.busy || !raw.trim()}>
            {save.busy ? 'Restoring…' : 'Restore'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Export JSON" htmlFor="restore-json">
          <textarea
            id="restore-json"
            rows={10}
            value={raw}
            onChange={(e) => setRaw(e.target.value)}
            className={`${textareaClass} font-mono text-xs`}
          />
        </Field>
        <label className="text-sm text-muted-foreground">
          Or choose a file{' '}
          <input
            type="file"
            accept="application/json,.json"
            className="text-sm file:mr-2 file:rounded-[8px] file:border-0 file:bg-accent file:px-2.5 file:py-1 file:text-foreground"
            onChange={(event) => void readFile(event)}
          />
        </label>
        <Problem>{save.problem}</Problem>
      </div>
    </PanelSheet>
  );
}
