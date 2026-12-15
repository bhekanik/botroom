import type { RunRow, Store } from '../../store/index.ts';
import type { ScheduleRuns } from '../../work/index.ts';
import type { Late } from './late.ts';

export function createScheduledRoot(deps: {
  store: Pick<Store, 'db'>;
  scheduleRuns: Pick<ScheduleRuns, 'get'>;
  originOf: (runId: string) => string | undefined;
  late: Pick<Late, 'reminderRequests' | 'webhooks'>;
}) {
  const { store, scheduleRuns, originOf, late } = deps;
  return function scheduledRoot(rootRunId: string) {
    const root = store.db
      .prepare('SELECT id, chatId, requestId FROM runs WHERE id=? AND rootRunId=id')
      .get(rootRunId) as Pick<RunRow, 'id' | 'chatId' | 'requestId'> | undefined;
    if (
      !root ||
      originOf(root.id) !== 'internal' ||
      late.reminderRequests.isOccurrence(root.requestId)
    )
      return null;
    const scheduled = scheduleRuns.get(root.requestId);
    if (scheduled) return { scheduleId: scheduled.scheduleId, chatId: scheduled.deliveryChatId };
    const trustedWebhook = late.webhooks?.trustedTask(root.chatId);
    if (trustedWebhook)
      return { scheduleId: trustedWebhook.triggerId, chatId: trustedWebhook.deliveryChatId };
    if (!root.requestId.startsWith('schedule-')) return null;
    const occurrence = store.db
      .prepare('SELECT scheduleId FROM schedule_occurrences WHERE id=?')
      .get(root.requestId) as { scheduleId: string } | undefined;
    return occurrence ? { scheduleId: occurrence.scheduleId, chatId: root.chatId } : null;
  };
}
