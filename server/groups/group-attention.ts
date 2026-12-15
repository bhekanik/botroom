import type { Groups } from './groups.ts';
import { GROUP_ESCALATION_EVENTS } from './group-records.ts';
import type { GroupRow, GroupEscalationClear, GroupEscalationRow } from './group-records.ts';
const inList = (list: readonly unknown[]) => list.map(() => '?').join(',');

export function markRead(
  groups: Groups,
  groupId: string,
  account: string,
  throughId: number,
  at = groups.now(),
): void {
  groups.db
    .prepare(
      'INSERT INTO group_reads VALUES (?,?,?,?) ON CONFLICT(groupId,account) DO UPDATE SET throughId=MAX(throughId,excluded.throughId), at=MAX(at,excluded.at)',
    )
    .run(groupId, account, throughId, at);
}

export function unread(
  groups: Groups,
  group: Pick<GroupRow, 'id' | 'botReplyAt'>,
  account: string,
): number {
  const read = (groups.db
    .prepare('SELECT throughId, at FROM group_reads WHERE groupId=? AND account=?')
    .get(group.id, account) as { throughId: number; at: number } | undefined) ?? {
    throughId: 0,
    at: 0,
  };
  const people = (
    groups.db
      .prepare(
        "SELECT COUNT(*) AS n FROM group_messages WHERE groupId=? AND id>? AND kind='person' AND author!=?",
      )
      .get(group.id, read.throughId, account) as { n: number }
  ).n;
  return people + (group.botReplyAt && group.botReplyAt > read.at ? 1 : 0);
}

export function lastMessageId(groups: Groups, groupId: string): number {
  return (
    (
      groups.db
        .prepare('SELECT MAX(id) AS id FROM group_messages WHERE groupId=?')
        .get(groupId) as { id: number | null }
    ).id ?? 0
  );
}

export function raiseEscalation(
  groups: Groups,
  {
    groupId,
    chatId,
    botId,
    replyId,
    account,
    at,
  }: {
    groupId: string;
    chatId: string;
    botId: string;
    replyId: string;
    account: string;
    at: number;
  },
): boolean {
  if (!groups.isMember(account, groupId)) return false;
  const answered = groups.db
    .prepare(
      "SELECT 1 FROM group_messages WHERE groupId=? AND author=? AND kind='person' AND created>=? LIMIT 1",
    )
    .get(groupId, account, at);
  const now = groups.now();
  return (
    groups.db
      .prepare(
        `INSERT OR IGNORE INTO group_escalations (groupId,chatId,botId,replyId,account,created,status,clearedAt,clearedBy) VALUES (?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        groupId,
        chatId,
        botId,
        replyId,
        account,
        now,
        answered ? GROUP_ESCALATION_EVENTS.replied.to : GROUP_ESCALATION_EVENTS.raise.to,
        answered ? now : null,
        answered ? 'replied' : null,
      ).changes > 0 && !answered
  );
}

export function clearEscalations(
  groups: Groups,
  groupId: string,
  event: GroupEscalationClear,
  { account }: { account?: string } = {},
): string[] {
  const { from, to } = GROUP_ESCALATION_EVENTS[event];
  const where = `groupId=? AND status IN (${inList(from)})${account ? ' AND account=?' : ''}`;
  const args = [groupId, ...from, ...(account ? [account] : [])];
  const accounts = [
    ...new Set(
      (
        groups.db.prepare(`SELECT account FROM group_escalations WHERE ${where}`).all(...args) as {
          account: string;
        }[]
      ).map((row) => row.account),
    ),
  ];
  if (accounts.length)
    groups.db
      .prepare(`UPDATE group_escalations SET status=?, clearedAt=?, clearedBy=? WHERE ${where}`)
      .run(to, groups.now(), event, ...args);
  return accounts;
}

export function openEscalations(
  groups: Groups,
  groupId: string | null = null,
): GroupEscalationRow[] {
  return groupId
    ? (groups.db
        .prepare("SELECT * FROM group_escalations WHERE status='open' AND groupId=? ORDER BY id")
        .all(groupId) as GroupEscalationRow[])
    : (groups.db
        .prepare("SELECT * FROM group_escalations WHERE status='open' ORDER BY id")
        .all() as GroupEscalationRow[]);
}
