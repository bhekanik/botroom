import type { DatabaseSync } from 'node:sqlite';
import type { WatchedItem } from '../watches.ts';

export function readWatchedItem(db: DatabaseSync, itemId: string): WatchedItem | null {
  return (
    (db
      .prepare(
        `SELECT id,botId,account,title,status,doneWhen,nextAction,nextActionAt,waitingOn,authority,lastOutcome,revision
        FROM work_items WHERE id=?`,
      )
      .get(itemId) as WatchedItem | undefined) ?? null
  );
}
