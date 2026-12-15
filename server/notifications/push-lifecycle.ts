import type { DatabaseSync } from 'node:sqlite';
import type { Apns } from './apns.ts';
import type { AttentionItem } from './attention.ts';
import { escalationPayload, itemKey, needsYouPayload } from './push-payloads.ts';
import type { PushPayload } from './push-payloads.ts';

export type ActivePushRow = {
  key: string;
  account: string;
  kind: string;
  chatId: string;
  cardId: string | null;
  tag: string;
  expiresAt: number | null;
  created: number;
};

export type StaleClearBatch = {
  account: string;
  clearedTags: string[];
  clearedCardIds: string[];
  clearedChatIds: string[];
};

export function initActivePushTable(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS push_active (
    key TEXT NOT NULL,
    account TEXT NOT NULL,
    kind TEXT NOT NULL,
    chatId TEXT NOT NULL,
    cardId TEXT,
    tag TEXT NOT NULL,
    expiresAt INTEGER,
    created INTEGER NOT NULL,
    PRIMARY KEY(key, account)
  );
  CREATE INDEX IF NOT EXISTS push_active_account ON push_active(account);
  CREATE INDEX IF NOT EXISTS push_active_expires ON push_active(expiresAt) WHERE expiresAt IS NOT NULL;`);
}

export function recordActivePush(
  db: DatabaseSync,
  row: Omit<ActivePushRow, 'created'>,
  now: number,
): void {
  db.prepare(
    `INSERT INTO push_active(key,account,kind,chatId,cardId,tag,expiresAt,created)
     VALUES (?,?,?,?,?,?,?,?)
     ON CONFLICT(key, account) DO UPDATE SET
       kind=excluded.kind,
       chatId=excluded.chatId,
       cardId=excluded.cardId,
       tag=excluded.tag,
       expiresAt=excluded.expiresAt,
       created=excluded.created`,
  ).run(row.key, row.account, row.kind, row.chatId, row.cardId, row.tag, row.expiresAt, now);
}

export function collectStalePushes(
  db: DatabaseSync,
  {
    now,
    isPendingKey,
    hasUnreadReplies,
  }: {
    now: number;
    isPendingKey: (account: string, key: string) => boolean;
    hasUnreadReplies?: ((account: string, chatId: string) => boolean) | null;
  },
): StaleClearBatch[] {
  const rows = db.prepare('SELECT * FROM push_active').all() as ActivePushRow[];
  const stale: ActivePushRow[] = [];
  for (const row of rows) {
    const expired = row.expiresAt !== null && row.expiresAt <= now;
    if (expired) {
      stale.push(row);
      continue;
    }
    if (row.kind === 'result') {
      if (hasUnreadReplies && !hasUnreadReplies(row.account, row.chatId)) {
        stale.push(row);
      }
      continue;
    }
    if (!isPendingKey(row.account, row.key)) {
      stale.push(row);
    }
  }
  if (!stale.length) return [];
  const del = db.prepare('DELETE FROM push_active WHERE key=? AND account=?');
  const byAccount = new Map<
    string,
    { tags: Set<string>; cardIds: Set<string>; chatIds: Set<string> }
  >();
  for (const row of stale) {
    del.run(row.key, row.account);
    let bucket = byAccount.get(row.account);
    if (!bucket) {
      bucket = { tags: new Set(), cardIds: new Set(), chatIds: new Set() };
      byAccount.set(row.account, bucket);
    }
    bucket.tags.add(row.tag);
    if (row.cardId) bucket.cardIds.add(row.cardId);
    if (row.kind === 'result') bucket.chatIds.add(row.chatId);
  }
  return [...byAccount.entries()].map(([account, bucket]) => ({
    account,
    clearedTags: [...bucket.tags],
    clearedCardIds: [...bucket.cardIds],
    clearedChatIds: [...bucket.chatIds],
  }));
}

export function nextPushExpiry(db: DatabaseSync): number | null {
  const row = db
    .prepare('SELECT MIN(expiresAt) AS earliest FROM push_active WHERE expiresAt IS NOT NULL')
    .get() as { earliest: number | null } | undefined;
  return typeof row?.earliest === 'number' && Number.isFinite(row.earliest) ? row.earliest : null;
}

export function armExpiryTimer(
  db: DatabaseSync,
  now: number,
  onDue: () => void,
): ReturnType<typeof setTimeout> | null {
  const earliest = nextPushExpiry(db);
  if (earliest === null) return null;
  const waitMs = Math.min(2_147_483_647, Math.max(25, earliest - now));
  const timer = setTimeout(onDue, waitMs);
  timer.unref?.();
  return timer;
}

export async function clearStalePushes(
  db: DatabaseSync,
  apns: Apns | null,
  {
    now,
    items,
    visibleItems,
    hasUnreadReplies,
  }: {
    now: number;
    items: AttentionItem[];
    visibleItems: (items: AttentionItem[], account: string) => AttentionItem[];
    hasUnreadReplies?: ((account: string, chatId: string) => boolean) | null;
  },
): Promise<void> {
  const pendingByAccount = new Map<string, Set<string>>();
  const isPendingKey = (account: string, key: string) => {
    let keys = pendingByAccount.get(account);
    if (!keys) {
      try {
        keys = new Set(visibleItems(items, account).map(itemKey));
      } catch {
        keys = new Set();
      }
      pendingByAccount.set(account, keys);
    }
    return keys.has(key);
  };
  for (const batch of collectStalePushes(db, { now, isPendingKey, hasUnreadReplies })) {
    try {
      await apns?.clearNotifications(batch.account, {
        clearedTags: batch.clearedTags,
        clearedCardIds: batch.clearedCardIds,
        clearedChatIds: batch.clearedChatIds,
      });
    } catch {}
  }
}

export function recordDeliveredItem(
  db: DatabaseSync,
  account: string,
  chatId: string,
  entry: { payload: PushPayload; item: AttentionItem },
  now: number,
): void {
  recordActivePush(
    db,
    {
      key: itemKey(entry.item),
      account,
      kind: entry.item.kind,
      chatId,
      cardId: entry.payload.cardId ?? entry.item.target,
      tag: entry.payload.tag,
      expiresAt:
        typeof entry.item.expiresAt === 'number' && Number.isFinite(entry.item.expiresAt)
          ? Math.trunc(entry.item.expiresAt)
          : null,
    },
    now,
  );
}

export function recordDeliveredResult(
  db: DatabaseSync,
  account: string,
  chatId: string,
  rootRunId: string,
  payload: PushPayload,
  now: number,
): void {
  recordActivePush(
    db,
    {
      key: `result:${rootRunId}`,
      account,
      kind: 'result',
      chatId,
      cardId: payload.cardId ?? null,
      tag: payload.tag,
      expiresAt: null,
    },
    now,
  );
}

export function accountPushEntry(
  bot: { id: string; name: string },
  chatId: string,
  fresh: AttentionItem[],
  waiting: AttentionItem[],
  visibleItems: (items: AttentionItem[], account: string) => AttentionItem[],
  account: string,
): { payload: PushPayload; item: AttentionItem } | null {
  try {
    const seen = new Set(visibleItems(waiting, account).map(itemKey));
    const mine = fresh.filter((item) => seen.has(itemKey(item)));
    if (!mine.length) return null;
    const first = mine[0]!;
    const payload =
      first.kind === 'escalation'
        ? escalationPayload({
            botName: bot.name,
            groupId: first.groupId,
            chatId,
            reply: first.reply,
            asks: seen.size,
            body: first.body,
            subtitle: first.subtitle,
            expiresAt: first.expiresAt,
            priority: first.priority,
            timestamp: first.at,
            badge: seen.size,
          })
        : needsYouPayload({
            botName: bot.name,
            botId: bot.id,
            chatId,
            target: first.target,
            asks: seen.size,
            body: first.body,
            subtitle: first.subtitle,
            expiresAt: first.expiresAt,
            priority: first.priority,
            options: first.options,
            imageUrl: first.imageUrl,
            timestamp: first.at,
            badge: seen.size,
          });
    return { payload, item: first };
  } catch {
    return null;
  }
}
