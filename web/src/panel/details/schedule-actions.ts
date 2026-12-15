import {
  undoPreference,
  createSchedule,
  deleteSchedule,
  editSchedule,
  type Bot,
  type Schedule,
  type ScheduleSpecBody,
} from '@/data';
import { useToast } from '@/components';
import { useBusyAction as useAction } from '@/forms';
import { useWorkspace } from '@/workspace-context';
import { useEnsureChat } from '../use-chat';
import type { ScheduleDraft } from './schedule-draft';

export function useScheduleActions({
  bot,
  schedule,
  removed,
  draft,
  save,
  remove,
  onOpenChange,
}: {
  bot: Bot;
  schedule: Schedule | null;
  removed: boolean;
  draft: ScheduleDraft;
  save: ReturnType<typeof useAction>;
  remove: ReturnType<typeof useAction>;
  onOpenChange: (open: boolean) => void;
}) {
  const { refresh } = useWorkspace();
  const ensureChat = useEnsureChat(bot.id);
  const toast = useToast();
  const refreshOnRefusal = <T>(request: Promise<T>) =>
    request.catch((reason) => {
      void refresh().catch(() => {});
      throw reason;
    });
  const finish = async () => {
    onOpenChange(false);
    await refresh();
  };
  const undoOf = (auditId: number | null) =>
    auditId !== null
      ? {
          label: 'Undo',
          run: () => {
            void undoPreference({ botId: bot.id, id: auditId, expectedRevision: auditId }).then(
              () => refresh(),
              () => toast.show('It changed again since; undo skipped'),
            );
          },
        }
      : undefined;

  const create = async (spec: ScheduleSpecBody) => {
    const ok = await save.run(async () => {
      const chatId = await ensureChat();
      await refreshOnRefusal(
        createSchedule(chatId, { prompt: draft.prompt, spec, requestId: draft.requestId }),
      );
      return true;
    });
    if (!ok) return;
    await finish();
    toast.show('Schedule created');
  };
  const edit = async (target: Schedule, spec: ScheduleSpecBody) => {
    const result = await save.run(() =>
      refreshOnRefusal(
        editSchedule(target.id, { prompt: draft.prompt, spec, expectedRevision: draft.openedAt }),
      ),
    );
    if (!result) return;
    await finish();
    const saved = target.enabled ? 'Schedule saved' : 'Schedule saved · still paused';
    toast.show(result.changed === false ? 'No changes to save' : saved, undoOf(result.auditId));
  };

  return {
    submit: async () => {
      const { spec, ready, formProblem, preview } = draft;
      if (!spec || !ready) {
        save.setProblem(
          formProblem || preview?.problem || 'Wait for the next runs to show, then save.',
        );
        return;
      }
      if (schedule === null || removed) await create(spec);
      else await edit(schedule, spec);
    },
    destroy: async () => {
      if (!schedule) return;
      const result = await remove.run(() =>
        refreshOnRefusal(deleteSchedule(schedule.id, draft.openedAt)),
      );
      if (!result) return;
      await finish();
      toast.show('Schedule deleted', undoOf(result.auditId));
    },
  };
}
