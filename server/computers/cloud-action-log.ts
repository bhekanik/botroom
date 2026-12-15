import { closeActionLog, crossingActions, openActionLog, recentActions } from './action-log.ts';
import type { ActionLogClose, ActionLogOpen, ActionLogRow } from './action-log.ts';
import type { Cloud } from './cloud.ts';

function failed(cloud: Cloud, error: unknown): void {
  cloud.store.log(
    null,
    'error',
    `Computer action log: ${String((error as Error).message).slice(0, 300)}`,
  );
}

export function noteActionOpen(cloud: Cloud, event: ActionLogOpen): number | null {
  try {
    return openActionLog(cloud.db, event, cloud.manager.now());
  } catch (error) {
    failed(cloud, error);
    return null;
  }
}

export function noteActionClose(cloud: Cloud, id: number, end: ActionLogClose): void {
  try {
    closeActionLog(cloud.db, id, end, cloud.manager.now());
  } catch (error) {
    failed(cloud, error);
  }
}

export function actionsOfBot(cloud: Cloud, botId: string, limit?: number): ActionLogRow[] {
  return recentActions(cloud.db, botId, limit);
}

export function actionsCrossing(
  cloud: Cloud,
  account: string,
  botIds: readonly string[],
  limit?: number,
): ActionLogRow[] {
  return crossingActions(
    cloud.db,
    botIds.filter((id) => (cloud.ownerOf(id) ?? 'owner') === account),
    limit,
  );
}
