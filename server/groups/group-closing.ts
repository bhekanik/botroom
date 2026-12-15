import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { Store } from '../store/index.ts';
import type { GroupRow, Groups } from './groups.ts';

export type GroupPhase = 'archived' | 'kept' | 'working' | 'retry' | 'closing' | 'open';
export type GroupCloseVerdict = 'changed' | 'retry' | 'archive';
export type GroupDue = { at: number; reason: 'resolved' | 'quiet' };
export type GroupClosingContext = {
  at?: number;
  persistent?: boolean;
  attempt?: number;
  error?: string;
};
type ClosingValue = (context: GroupClosingContext) => SQLInputValue | undefined;
type GroupClosingSpec = {
  set: Record<string, ClosingValue | [expression: string, value: ClosingValue]>;
  bump?: boolean;
  only?: string;
};
export type GroupClosingEvent = keyof typeof GROUP_CLOSING_EVENTS;

type GroupDream = {
  start(input: { chatId: string; requestId: string }, options: { kind: 'close' }): { id: string };
  wait(jobId: string): Promise<{ chatId?: string; status: string } | null | undefined>;
};
export type GroupPending = { kind: string; chatId: string; target?: unknown };
export type GroupPublish = (
  type: 'group.updated' | 'attention.changed',
  data: { groupId: string } | { accountContext: null },
  audience: Set<string>,
) => void;
export type GroupCloserOptions = {
  store: Store;
  groups: Groups;
  dream: GroupDream;
  conversationLife: { metadata(chatId: string): { resolved?: unknown } };
  pending?: () => GroupPending[];
  publish?: GroupPublish;
  now?: () => number;
  log?: (message: string) => void;
};

export const QUIET_MS = 3 * 86_400_000;
export const RESOLVED_GRACE_MS = 86_400_000;
export const NOTICE_MS = 2 * 86_400_000;
export const SWEEP_MS = 3_600_000;

export function groupPhase(
  group: Pick<GroupRow, 'archivedAt' | 'persistent' | 'closeError' | 'closingSince'>,
  working: () => unknown,
): GroupPhase {
  if (group.archivedAt !== null) return 'archived';
  if (group.persistent === 1) return 'kept';
  if (working()) return 'working';
  if (group.closeError) return 'retry';
  if (group.closingSince !== null) return 'closing';
  return 'open';
}
const CLOSABLE_PHASES = Object.freeze(['open', 'closing', 'retry']);
export function closeVerdict(
  started: Pick<GroupRow, 'lastActivity'>,
  current: Pick<GroupRow, 'archivedAt' | 'persistent' | 'lastActivity'> | null | undefined,
  failed: boolean,
): GroupCloseVerdict {
  if (
    !current ||
    current.archivedAt !== null ||
    current.persistent === 1 ||
    current.lastActivity !== started.lastActivity
  )
    return 'changed';
  return failed ? 'retry' : 'archive';
}

export const GROUP_CLOSING_EVENTS = Object.freeze({
  activity: Object.freeze({
    set: {
      lastActivity: (c: GroupClosingContext) => c.at,
      resolvedAt: () => null,
      closeAttempts: () => 0,
      closeError: () => null,
      closingSince: () => null,
    },
    bump: true,
  }),
  botReplied: Object.freeze({
    set: {
      botReplyAt: (c: GroupClosingContext) => c.at,
      lastActivity: (c: GroupClosingContext) => c.at,
      resolvedAt: () => null,
    },
  }),
  keepChanged: Object.freeze({
    set: {
      persistent: (c: GroupClosingContext) => (c.persistent ? 1 : 0),
      closeAttempts: () => 0,
      closeError: () => null,
      closingSince: () => null,
    },
  }),
  beginClose: Object.freeze({
    set: {
      closingSince: ['COALESCE(closingSince, ?)', (c: GroupClosingContext) => c.at] as [
        string,
        ClosingValue,
      ],
      closeAttempts: (c: GroupClosingContext) => c.attempt,
    },
  }),
  closeFailed: Object.freeze({ set: { closeError: (c: GroupClosingContext) => c.error } }),
  archive: Object.freeze({
    set: {
      archivedAt: (c: GroupClosingContext) => c.at,
      closeError: () => null,
      closingSince: () => null,
    },
    bump: true,
    only: 'archivedAt IS NULL',
  }),
  lastPersonLeft: Object.freeze({ set: { archivedAt: (c: GroupClosingContext) => c.at } }),
  restore: Object.freeze({
    set: {
      archivedAt: () => null,
      resolvedAt: () => null,
      closeAttempts: () => 0,
      closeError: () => null,
      closingSince: () => null,
      lastActivity: (c: GroupClosingContext) => c.at,
    },
    bump: true,
  }),
  resolve: Object.freeze({ set: { resolvedAt: (c: GroupClosingContext) => c.at } }),
  unresolve: Object.freeze({ set: { resolvedAt: () => null } }),
});

export function applyGroupClosingEvent(
  db: DatabaseSync,
  groupId: string,
  event: GroupClosingEvent,
  context: GroupClosingContext = {},
): number | bigint {
  const spec: GroupClosingSpec | null = Object.hasOwn(GROUP_CLOSING_EVENTS, event)
    ? GROUP_CLOSING_EVENTS[event]
    : null;
  if (!spec) throw new Error(`Unknown group closing event: ${event}`);
  const columns = Object.entries(spec.set).map(
    ([column, entry]): [string, SQLInputValue | undefined] =>
      Array.isArray(entry)
        ? [`${column}=${entry[0]}`, entry[1](context)]
        : [`${column}=?`, entry(context)],
  );
  const sql = `UPDATE groups SET ${[...columns.map(([part]) => part), ...(spec.bump ? ['revision=revision+1'] : [])].join(', ')} WHERE id=?${spec.only ? ` AND ${spec.only}` : ''}`;
  return db.prepare(sql).run(...columns.map(([, value]) => value as SQLInputValue), groupId)
    .changes;
}

export function createGroupCloser({
  store,
  groups,
  dream,
  conversationLife,
  pending = () => [],
  publish = () => {},
  now = Date.now,
  log = () => {},
}: GroupCloserOptions) {
  const db = store.db;
  const ran = (chatId: string) =>
    !!db.prepare('SELECT 1 FROM runs WHERE chatId=? LIMIT 1').get(chatId);
  const chatsIn = (groupId: string) => groups.chatsOf(groupId);
  const familyOf = (chatId: string) =>
    (db.prepare('SELECT id FROM chats WHERE rootId=?').all(chatId) as { id: string }[]).map(
      (row) => row.id,
    );
  const announce = (groupId: string) =>
    publish('group.updated', { groupId }, new Set(groups.people(groupId)));

  function open(group: GroupRow): boolean {
    if (groups.queued(group.id).length) return true;
    const waiting = pending();
    for (const { chatId } of chatsIn(group.id)) {
      const family = familyOf(chatId);
      if (family.some((id) => store.run(id))) return true;
      if (waiting.some((item) => item.kind !== 'escalation' && family.includes(item.chatId)))
        return true;
      if (
        db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='schedules'").get() &&
        family.some((id) =>
          db.prepare('SELECT 1 FROM schedules WHERE chatId=? AND enabled=1').get(id),
        )
      )
        return true;
    }
    return false;
  }
  function resolved(group: GroupRow): boolean {
    const ever = chatsIn(group.id).filter((row) => ran(row.chatId));
    return ever.length > 0 && ever.every((row) => conversationLife.metadata(row.chatId).resolved);
  }
  function due(group: GroupRow, at = now()): GroupDue | null {
    if (!CLOSABLE_PHASES.includes(groupPhase(group, () => open(group)))) return null;
    const quiet = group.lastActivity + QUIET_MS;
    const done = group.resolvedAt ? group.resolvedAt + RESOLVED_GRACE_MS : Infinity;
    return done < quiet ? { at: done, reason: 'resolved' } : { at: quiet, reason: 'quiet' };
  }
  function closing(group: GroupRow, at = now()): GroupDue | null {
    const when = due(group, at);
    return when && when.at - at <= NOTICE_MS ? when : null;
  }

  function archive(group: GroupRow, kept: string[]): void {
    applyGroupClosingEvent(db, group.id, 'archive', { at: now() });
    const asked = groups.clearEscalations(group.id, 'closed');
    if (asked.length) publish('attention.changed', { accountContext: null }, new Set(asked));
    groups.system(
      group.id,
      kept.length
        ? `Tidied · what mattered is in ${kept.join(' and ')}’s memory · Restore to keep talking`
        : 'Tidied · Restore to keep talking',
    );
    announce(group.id);
  }

  async function close(group: GroupRow): Promise<'changed' | 'retry' | 'archived'> {
    const attempt = group.closeAttempts + 1;
    applyGroupClosingEvent(db, group.id, 'beginClose', { at: now(), attempt });
    const chats = chatsIn(group.id).filter((row) => ran(row.chatId));
    const names: string[] = [];
    let failed = false;
    for (const { botId, chatId } of chats) {
      try {
        const job = dream.start(
          { chatId, requestId: `close:${group.id}:${attempt}` },
          { kind: 'close' },
        );
        const finished = await dream.wait(job.id);
        if (finished?.chatId !== chatId || !['completed', 'no-op'].includes(finished.status)) {
          failed = true;
          continue;
        }
        try {
          names.push(store.bot(botId).name);
        } catch {}
      } catch {
        failed = true;
      }
    }
    const current = groups.get(group.id);
    const verdict = closeVerdict(group, current, failed);
    if (verdict === 'changed') return 'changed';
    if (verdict === 'retry') {
      applyGroupClosingEvent(db, group.id, 'closeFailed', {
        error: 'Couldn’t close this group yet; Botroom will try again.',
      });
      log(`Group ${group.id} could not close (attempt ${attempt}).`);
      announce(group.id);
      return 'retry';
    }
    archive(group, names);
    return 'archived';
  }

  let running = false;
  return {
    due,
    closing,
    async sweep() {
      if (running) return [];
      running = true;
      const results: { groupId: string; result: 'changed' | 'retry' | 'archived' }[] = [];
      try {
        for (const group of db
          .prepare('SELECT * FROM groups WHERE archivedAt IS NULL AND persistent=0')
          .all() as GroupRow[]) {
          const isResolved = !open(group) && resolved(group);
          if (isResolved && !group.resolvedAt)
            applyGroupClosingEvent(db, group.id, 'resolve', { at: now() });
          if (!isResolved && group.resolvedAt) applyGroupClosingEvent(db, group.id, 'unresolve');
          const fresh = groups.get(group.id);
          if (!fresh) continue;
          const when = due(fresh);
          if (when && when.at <= now())
            results.push({ groupId: group.id, result: await close(fresh) });
        }
      } finally {
        running = false;
      }
      return results;
    },
    restore(
      account: string,
      groupId: string,
      nameOf: (account: string) => string | null | undefined,
    ) {
      const group = groups.require(groupId);
      if (!groups.isMember(account, groupId)) throw new Error('Group not found.');
      if (group.archivedAt === null) return { ok: true };
      applyGroupClosingEvent(db, groupId, 'restore', { at: now() });
      groups.system(groupId, `${nameOf(account) ?? 'Someone'} restored this group`, account);
      announce(groupId);
      return { ok: true };
    },
  };
}

export function createGroupSweeps({
  groupCloser,
  store,
}: {
  groupCloser: { sweep(): Promise<unknown> };
  store: Pick<Store, 'log'>;
}) {
  const sweepGroups = () => {
    void groupCloser
      .sweep()
      .catch(() => store.log(null, 'groups', 'Closing groups failed; it will try again.'));
  };
  const groupSweep = setInterval(sweepGroups, SWEEP_MS);
  groupSweep.unref();
  const firstGroupSweep = setTimeout(sweepGroups, 60_000);
  firstGroupSweep.unref();
  return { sweepGroups, groupSweep, firstGroupSweep };
}
