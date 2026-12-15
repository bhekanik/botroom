import { useState } from 'react';
import { STANDING_WORDS, setScheduleStanding, standingChoices, standingOf } from '@/data';
import type { Schedule } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { useAction } from '@/forms';
import { Button } from '@/components/ui/button';

export function StandingEditor({ schedule, onClose }: { schedule: Schedule; onClose: () => void }) {
  const { refresh } = useWorkspace();
  const action = useAction();
  const choices = standingChoices(schedule.spec.source?.tool);
  const [openedAt] = useState(schedule.revision);
  const [selected, setSelected] = useState(() => new Set(standingOf(schedule.spec)));
  const toggle = (tool: string, on: boolean) =>
    setSelected((previous) => {
      const next = new Set(previous);
      if (on) next.add(tool);
      else next.delete(tool);
      return next;
    });
  const save = () =>
    void action
      .run('standing', async () => {
        const ordered = choices.filter((tool) => selected.has(tool));
        await setScheduleStanding(
          schedule.id,
          ordered as [string, string, string, string],
          openedAt,
        );
        await refresh();
      })
      .then((saved) => {
        if (saved) onClose();
      });
  return (
    <form
      className="mt-2 flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <fieldset disabled={action.pending !== null} className="flex flex-col gap-2">
        <legend className="mb-1 text-sm text-muted-foreground">
          It does these on its own. Each is recorded and you can undo it for 30 days.
        </legend>
        {choices.map((tool) => (
          <label key={tool} className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-current"
              checked={selected.has(tool)}
              onChange={(event) => toggle(tool, event.currentTarget.checked)}
            />
            <span>{STANDING_WORDS[tool]}</span>
          </label>
        ))}
      </fieldset>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={action.pending !== null}>
          {action.pending !== null ? 'Saving…' : 'Save'}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={action.pending !== null}
          onClick={onClose}
        >
          Cancel
        </Button>
      </div>
      {action.error && (
        <p role="alert" className="text-sm text-destructive">
          {action.error}
        </p>
      )}
    </form>
  );
}
