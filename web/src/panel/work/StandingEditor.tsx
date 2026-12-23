import { useState } from 'react';
import { STANDING_WORDS, setScheduleStanding, standingChoices, standingOf } from '@/data';
import type { Schedule } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { useAction } from '@/forms';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { FieldLegend, FieldSet, FieldError } from '@/components/ui/field';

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
      <FieldSet disabled={action.pending !== null} className="gap-2">
        <FieldLegend variant="label" className="mb-1 font-normal text-muted-foreground">
          It does these on its own. Each is recorded and you can undo it for 30 days.
        </FieldLegend>
        {choices.map((tool) => (
          <Label key={tool} className="items-start font-normal">
            <Checkbox
              className="mt-0.5"
              checked={selected.has(tool)}
              onCheckedChange={(checked) => toggle(tool, checked === true)}
            />
            <span>{STANDING_WORDS[tool]}</span>
          </Label>
        ))}
      </FieldSet>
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
      {action.error && <FieldError>{action.error}</FieldError>}
    </form>
  );
}
