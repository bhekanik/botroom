import type { Groups } from './groups.ts';
import { GROUP_LIMITS, GROUP_QUEUE_TRANSITIONS } from './group-records.ts';
import type { GroupQueueStatus, GroupQueueRow } from './group-records.ts';

const queueEvent = (status: GroupQueueStatus) =>
  Object.values(GROUP_QUEUE_TRANSITIONS).find(
    (event) => event.to === status && event !== GROUP_QUEUE_TRANSITIONS.restart,
  );
const inList = (list: readonly unknown[]) => list.map(() => '?').join(',');

export function enqueue(
  groups: Groups,
  groupId: string,
  botId: string,
  messageId: number,
  account: string,
): void {
  if (
    groups.db
      .prepare('SELECT 1 FROM group_queue WHERE messageId=? AND botId=?')
      .get(messageId, botId)
  )
    return;
  const depth = (
    groups.db
      .prepare(
        "SELECT COUNT(*) AS n FROM group_queue WHERE groupId=? AND botId=? AND status IN ('queued','delivering')",
      )
      .get(groupId, botId) as { n: number }
  ).n;
  if (depth >= GROUP_LIMITS.queue)
    throw new Error(
      'That bot already has five requests waiting here. Try again when it catches up.',
    );
  groups.db
    .prepare(
      "INSERT OR IGNORE INTO group_queue (groupId,botId,messageId,account,status,created) VALUES (?,?,?,?,'queued',?)",
    )
    .run(groupId, botId, messageId, account, groups.now());
}

export function nextQueued(groups: Groups, groupId: string, botId: string): GroupQueueRow | null {
  return (
    (groups.db
      .prepare(
        "SELECT * FROM group_queue WHERE groupId=? AND botId=? AND status='queued' ORDER BY id LIMIT 1",
      )
      .get(groupId, botId) as GroupQueueRow | undefined) ?? null
  );
}

export function queued(groups: Groups, groupId: string): GroupQueueRow[] {
  return groups.db
    .prepare(
      "SELECT * FROM group_queue WHERE groupId=? AND status IN ('queued','delivering') ORDER BY id",
    )
    .all(groupId) as GroupQueueRow[];
}

export function markQueue(
  groups: Groups,
  id: number,
  status: GroupQueueStatus,
  error: string | null = null,
): boolean {
  const event = queueEvent(status);
  if (!event) return false;
  return (
    groups.db
      .prepare(
        `UPDATE group_queue SET status=?, error=? WHERE id=? AND status IN (${inList(event.from)})`,
      )
      .run(status, error, id, ...event.from).changes > 0
  );
}

export function cancelQueued(
  groups: Groups,
  groupId: string,
  { account, botId }: { account?: string; botId?: string } = {},
): void {
  const { from, to } = GROUP_QUEUE_TRANSITIONS.cancel;
  groups.db
    .prepare(
      `UPDATE group_queue SET status=? WHERE groupId=? AND status IN (${inList(from)})${account ? ' AND account=?' : ''}${botId ? ' AND botId=?' : ''}`,
    )
    .run(to, groupId, ...from, ...(account ? [account] : []), ...(botId ? [botId] : []));
}

export function cursor(groups: Groups, groupId: string, botId: string): number {
  return (
    (
      groups.db
        .prepare('SELECT throughAt FROM group_cursors WHERE groupId=? AND botId=?')
        .get(groupId, botId) as { throughAt: number } | undefined
    )?.throughAt ?? 0
  );
}

export function setCursor(groups: Groups, groupId: string, botId: string, throughAt: number): void {
  groups.db
    .prepare(
      'INSERT INTO group_cursors VALUES (?,?,?) ON CONFLICT(groupId,botId) DO UPDATE SET throughAt=excluded.throughAt',
    )
    .run(groupId, botId, throughAt);
}
