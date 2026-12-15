import { useEffect, useState } from 'react';
import { saveNote } from '@/data';
import { MEMORY_BODY_MAX, MEMORY_TITLE_MAX, memoryTitle } from '@/transcript';
import { Button } from '@/components/ui/button';
import { useWorkspace } from '@/workspace-context';
import { useToast } from '@/components';
import { Field, inputClass, PanelSheet, Problem, textareaClass } from '@/forms';
import { useBusyAction as useAction } from '@/forms';
import type { SaveMemoryTarget } from './use-message-actions';

export function SaveMemorySheet({
  target,
  onClose,
  onOpenMemory,
}: {
  target: SaveMemoryTarget | null;
  onClose: () => void;
  onOpenMemory: () => void;
}) {
  const { bot, refresh } = useWorkspace();
  const toast = useToast();
  const save = useAction();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  useEffect(() => {
    if (!target) return;
    setTitle(memoryTitle(target.text).slice(0, MEMORY_TITLE_MAX));
    setBody(target.text.slice(0, MEMORY_BODY_MAX));
    save.setProblem('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.entryId]);
  const submit = async () => {
    if (!target) return;
    const scope = { chatId: target.chatId, entryId: target.entryId };
    const saved = await save.run(async () => {
      await saveNote(scope.chatId, {
        source: { entryId: scope.entryId },
        note: { title: title.trim(), body, type: 'fact', tags: [] },
      });
      return true;
    });
    if (!saved) return;
    onClose();
    toast.show(`Saved to ${bot?.name ?? 'the bot'}’s memory`, { label: 'Open', run: onOpenMemory });
    await refresh().catch(() => {});
  };
  const duplicate = /Existing knowledge/.test(save.problem);
  const problem = duplicate
    ? 'This reply is already saved as a memory. Edit that note in Memory instead.'
    : save.problem;
  return (
    <PanelSheet
      open={!!target}
      onOpenChange={(next) => {
        if (!save.busy && !next) onClose();
      }}
      title="Save as memory"
      description={`A private note for ${bot?.name ?? 'this bot'}. It is remembered only where the people who can see this chat are present.`}
      onSubmit={() => void submit()}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose} disabled={save.busy}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.busy || !title.trim() || !body.trim()}>
            {save.busy ? 'Saving…' : 'Save memory'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Title" htmlFor="memory-title">
          <input
            id="memory-title"
            required
            maxLength={MEMORY_TITLE_MAX}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            className={inputClass}
          />
        </Field>
        <Field
          label="Note"
          htmlFor="memory-body"
          hint={
            body.length >= MEMORY_BODY_MAX
              ? `Only the first ${MEMORY_BODY_MAX.toLocaleString()} characters fit in a note.`
              : undefined
          }
        >
          <textarea
            id="memory-body"
            required
            maxLength={MEMORY_BODY_MAX}
            rows={9}
            value={body}
            onChange={(event) => setBody(event.target.value)}
            className={textareaClass}
          />
        </Field>
        <Problem>{problem}</Problem>
        {duplicate && (
          <div>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenMemory();
              }}
              className="text-sm font-medium text-foreground underline underline-offset-3 hover:text-foreground/80"
            >
              Open Memory
            </button>
          </div>
        )}
      </div>
    </PanelSheet>
  );
}
