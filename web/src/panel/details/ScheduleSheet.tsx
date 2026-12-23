import { specZone, type Bot, type Schedule } from '@/data';
import { ownsBot } from '@/sharing';
import { useWorkspace } from '@/workspace-context';
import { Field, PanelSheet, Problem, useBusyAction as useAction } from '@/forms';
import { useScheduleActions } from './schedule-actions';
import { isUnchanged, useScheduleDraft, type ScheduleDraft } from './schedule-draft';
import { ScheduleFooter } from './ScheduleFooter';
import { ScheduleNextRuns } from './ScheduleNextRuns';
import { ScheduleTimingFields } from './ScheduleTimingFields';
import { Textarea } from '@/components/ui/textarea';
import { FieldSet } from '@/components/ui/field';
export { DayPicker } from './ScheduleDayPicker';

function sheetDescription(botName: string, target: Schedule | null, mayEdit: boolean): string {
  if (!target)
    return 'Runs even when this browser is closed, with the permissions the bot already has. It grants nothing new.';
  if (!mayEdit) return 'Set up by someone else. It runs as them, so only they can change it.';
  return `Runs with the permissions ${botName} already has.${target.enabled ? '' : ' It stays paused until you turn it on.'}`;
}

function draftZone({ spec, form }: ScheduleDraft): string | undefined {
  return specZone(
    spec ?? { type: form.repeat, timezone: form.zone, days: form.windowed ? form.days : null },
  );
}

export function ScheduleSheet({
  bot,
  open,
  onOpenChange,
  schedule = null,
  removed = false,
}: {
  bot: Bot;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  schedule?: Schedule | null;
  removed?: boolean;
}) {
  const { state } = useWorkspace();
  const save = useAction();
  const remove = useAction();
  const target = removed ? null : schedule;
  const mayEdit = target?.runsAsYou !== false;
  const draft = useScheduleDraft(schedule, open, () => {
    save.setProblem('');
    remove.setProblem('');
  });
  const { submit, destroy } = useScheduleActions({
    bot,
    schedule,
    removed,
    draft,
    save,
    remove,
    onOpenChange,
  });
  const busy = save.busy || remove.busy;
  const unchanged = isUnchanged(draft, target);
  const zone = draftZone(draft);
  return (
    <PanelSheet
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
      title={target ? 'Edit schedule' : 'Schedule a task'}
      description={sheetDescription(bot.name, target, mayEdit)}
      onSubmit={() => void submit()}
      footer={
        <ScheduleFooter
          editing={target !== null}
          removed={removed}
          mayEdit={mayEdit}
          mayDelete={target !== null && (mayEdit || ownsBot(state, bot))}
          saving={save.busy}
          deleting={remove.busy}
          ready={draft.ready}
          unchanged={unchanged}
          hasTask={!!draft.prompt.trim()}
          previewed={!!draft.preview}
          onDelete={() => void destroy()}
          onCancel={() => onOpenChange(false)}
        />
      }
    >
      <FieldSet disabled={!mayEdit || busy}>
        {removed && (
          <Problem>
            This schedule was removed. Your fields are still here: create it as a new schedule, or
            close.
          </Problem>
        )}
        <Field label="Task" htmlFor="schedule-prompt">
          <Textarea
            id="schedule-prompt"
            value={draft.prompt}
            onChange={(e) => draft.setPrompt(e.target.value)}
            rows={3}
            required
            maxLength={16000}
            placeholder={`What should ${bot.name} do?`}
          />
        </Field>
        <ScheduleTimingFields
          form={draft.form}
          update={draft.update}
          mayEdit={mayEdit}
          zoned={zone !== undefined}
        />
        <ScheduleNextRuns
          spec={draft.spec}
          formProblem={draft.formProblem}
          preview={draft.preview}
          zone={zone}
        />
        <Problem>{save.problem || remove.problem}</Problem>
      </FieldSet>
    </PanelSheet>
  );
}
