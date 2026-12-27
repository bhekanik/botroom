import type { DatabaseSync } from 'node:sqlite';
import { latestRunsByChat, type Store } from '../store/index.ts';
import { chatAttentionSnapshot, requestCarriedOn, trimChatUnread } from './attention-chat.ts';
import { createAttentionEvents } from './attention-schema.ts';
import { failureSeen, seeFailure, seeThreads, type Reader } from './attention-seen.ts';
import type {
  AttentionItem,
  AttentionEvent,
  AttentionOptions,
  TranscriptView,
  TranscriptMessage,
  FailureSeenInput,
  ChatAttention,
  ReadThroughInput,
  ReceiptInput,
} from './attention-model.ts';

export { ATTENTION_CURSOR_EVENTS } from './attention-model.ts';
export type {
  AttentionItem,
  AttentionEvent,
  AttentionOptions,
  TranscriptView,
  TranscriptMessage,
  TranscriptEntry,
  FailureSeenInput,
  ChatAttention,
  ReadThroughInput,
  ReceiptInput,
} from './attention-model.ts';

const RESULT_ITEMS = 300;
const RECEIVED_PER_CHAT = 150;
export const ATTENTION_RETENTION_DAYS = 90;
export const ATTENTION_EXPIRE_LIMIT = 5_000;
export const ATTENTION_FIRST_SWEEP_MS = 600_000;
const DAY = 86_400_000;

type UnreadCache = { through: number; rows: Map<number, AttentionEvent> };

export class Attention {
  declare store: Store;
  declare db: DatabaseSync;
  declare monitor: NonNullable<AttentionOptions['monitor']>;
  declare pending: () => AttentionItem[];
  declare doctorSuperseded: (chatId: string, runId: string) => boolean;
  declare doctorJudged: (chatId: string, runId: string) => boolean;
  declare quietIn: NonNullable<AttentionOptions['quietIn']>;
  declare skips: NonNullable<AttentionOptions['skips']>;
  declare taskChats: NonNullable<AttentionOptions['taskChats']>;
  declare now: () => number;
  declare indexed: Set<string>;
  declare unreadCache: Map<string, UnreadCache>;
  declare seeded?: boolean;
  constructor(
    store: Store,
    {
      monitor,
      pending = () => [],
      doctorSuperseded = () => false,
      doctorJudged = () => false,
      quietIn = () => () => false,
      skips = () => false,
      taskChats = () => new Set(),
      now = Date.now,
    }: AttentionOptions = {},
  ) {
    this.store = store;
    this.db = store.db;
    this.monitor = monitor as NonNullable<AttentionOptions['monitor']>;
    this.pending = pending;
    this.doctorSuperseded = doctorSuperseded;
    this.doctorJudged = doctorJudged;
    this.quietIn = quietIn;
    this.skips = skips;
    this.taskChats = taskChats;
    this.now = now;
    this.indexed = new Set();
    this.unreadCache = new Map();
    this.db.exec(`CREATE TABLE IF NOT EXISTS attention_reads (
      accountId TEXT NOT NULL, eventId INTEGER NOT NULL, PRIMARY KEY(accountId,eventId));
      CREATE TABLE IF NOT EXISTS failure_seen (accountId TEXT NOT NULL, runId TEXT NOT NULL, PRIMARY KEY(accountId,runId));`);
    this.createEvents();
  }
  createEvents() {
    return createAttentionEvents(this.db);
  }
  seedIndexed() {
    if (this.seeded) return;
    this.seeded = true;
    for (const row of this.db
      .prepare(
        "SELECT DISTINCT chatId, json_extract(messageKey,'$[0]') AS entryId FROM attention_events",
      )
      .iterate()) {
      if (typeof row.entryId === 'string' || Number.isSafeInteger(row.entryId))
        this.indexed.add(JSON.stringify([row.chatId, row.entryId]));
    }
  }
  index(
    chatId: string,
    view: TranscriptView,
    { settled = true }: { settled?: boolean } = {},
  ): number {
    if (this.skips(chatId)) return 0;
    this.seedIndexed();
    const insert = this.db.prepare(
      'INSERT OR IGNORE INTO attention_events(chatId,messageKey,kind,timestamp) VALUES (?,?,?,?)',
    );
    const now = this.now(),
      cutoff =
        Number.isSafeInteger(now) && now > 0 ? now - ATTENTION_RETENTION_DAYS * DAY : -Infinity;
    let quiet: ((message: TranscriptMessage) => boolean) | null = null,
      inserted = 0;
    const entries = view?.entries || [],
      last = entries.at(-1);
    for (const entry of entries) {
      if (typeof entry.id !== 'string' && !Number.isSafeInteger(entry.id)) continue;
      const identity = JSON.stringify([chatId, entry.id]);
      if (this.indexed.has(identity)) continue;
      if (
        !settled &&
        entry === last &&
        entry.model?.some((m) => m.role === 'assistant' && m.stopReason === 'toolUse')
      )
        continue;
      for (const [index, message] of (entry.model || []).entries()) {
        if (message.role !== 'assistant') continue;
        quiet ??= this.quietIn(chatId, view!.entries!);
        if (quiet(message)) continue;
        const content =
          typeof message.content === 'string'
            ? message.content
            : Array.isArray(message.content)
              ? message.content
                  .filter((c) => c.type === 'text' && typeof c.text === 'string')
                  .map((c) => c.text)
                  .join('\n')
              : '';
        if (!content && !message.errorMessage) continue;
        const timestamp =
          Number.isFinite(message.timestamp) && Math.abs(message.timestamp as number) <= 8.64e15
            ? (message.timestamp as number)
            : null;
        if (timestamp !== null && timestamp < cutoff) continue;
        inserted += Number(
          insert.run(
            chatId,
            JSON.stringify([entry.id, index]),
            message.errorMessage ? 'failure' : 'reply',
            timestamp,
          ).changes,
        );
      }
      this.indexed.add(identity);
    }
    return inserted;
  }
  expire({ limit = ATTENTION_EXPIRE_LIMIT }: { limit?: number } = {}) {
    const none = { events: 0, reads: 0, more: false },
      now = this.now();
    if (!Number.isSafeInteger(now) || now <= 0 || !Number.isSafeInteger(limit) || limit < 1)
      return none;
    const cutoff = now - ATTENTION_RETENTION_DAYS * DAY;
    const due = this.db.prepare('SELECT 1 FROM attention_events WHERE timestamp<? LIMIT 1');
    if (!due.get(cutoff)) return none;
    const gone = this.store.tx(() => {
      const ids = (
        this.db
          .prepare(
            'SELECT id FROM attention_events WHERE timestamp<? ORDER BY timestamp, id LIMIT ?',
          )
          .all(cutoff, limit) as { id: number }[]
      ).map((row) => row.id);
      const list = JSON.stringify(ids);
      const reads = Number(
        this.db
          .prepare('DELETE FROM attention_reads WHERE eventId IN (SELECT value FROM json_each(?))')
          .run(list).changes,
      );
      const events = Number(
        this.db
          .prepare('DELETE FROM attention_events WHERE id IN (SELECT value FROM json_each(?))')
          .run(list).changes,
      );
      this.store.log(
        null,
        'retention',
        `Attention retention: removed ${events} attention event${events === 1 ? '' : 's'} older than ${ATTENTION_RETENTION_DAYS} days (before ${new Date(cutoff).toISOString()}) and ${reads} read receipt${reads === 1 ? '' : 's'} of them. The replies stay in their conversations.`,
      );
      return { ids, events, reads };
    });
    this.forget(gone.ids);
    return { events: gone.events, reads: gone.reads, more: !!due.get(cutoff) };
  }
  forget(eventIds: readonly number[]) {
    for (const cache of this.unreadCache.values()) for (const id of eventIds) cache.rows.delete(id);
  }
  unread(accountId: string): AttentionEvent[] {
    let cache = this.unreadCache.get(accountId);
    if (!cache) this.unreadCache.set(accountId, (cache = { through: 0, rows: new Map() }));
    const through = (
      this.db.prepare('SELECT COALESCE(MAX(id),0) AS id FROM attention_events').get() as {
        id: number;
      }
    ).id;
    if (through > cache.through) {
      for (const row of this.db
        .prepare(
          'SELECT e.* FROM attention_events e LEFT JOIN attention_reads r ON r.eventId=e.id AND r.accountId=? WHERE e.id>? AND e.id<=? AND r.eventId IS NULL ORDER BY e.id',
        )
        .all(accountId, cache.through, through) as AttentionEvent[])
        cache.rows.set(row.id, row);
      cache.through = through;
    }
    return [...cache.rows.values()];
  }
  seeFailure(reader: Reader, input: FailureSeenInput) {
    return seeFailure(this, reader, input);
  }
  seeThreads(reader: Reader, chatIds: readonly string[]) {
    return seeThreads(this, reader, chatIds);
  }
  failureSeen(account: string, runId: string): boolean {
    return failureSeen(this.db, account, runId);
  }
  async chatSnapshot(accountId: string, selected: string, options: { windowFirst?: unknown } = {}) {
    return chatAttentionSnapshot(this, accountId, selected, options);
  }
  async snapshot(
    accountId: string,
    selected?: string | null,
    {
      windowFirst = null,
      visibleChats = null,
      account = accountId,
    }: {
      windowFirst?: unknown;
      visibleChats?: ReadonlySet<string> | null;
      account?: string;
    } = {},
  ) {
    const tasks = this.taskChats();
    const initialChats = this.store.chats();
    for (const chat of initialChats) if (!tasks.has(chat.id)) await this.monitor(chat.id);
    const allChats = this.store.chats();
    const delegated = new Set(allChats.filter((chat) => chat.parentId).map((chat) => chat.id));
    const latestRuns = latestRunsByChat(this.db);
    const supersededFailure = (event: AttentionEvent) => {
      if (event.kind !== 'failure') return false;
      const run = latestRuns.get(event.chatId);
      if (run && this.doctorJudged(event.chatId, run.id)) return true;
      if (requestCarriedOn(this.db, event)) return true;
      if (!delegated.has(event.chatId)) return false;
      if (run && this.doctorSuperseded(event.chatId, run.id)) return true;
      return (
        Number.isFinite(event.timestamp) &&
        run?.status === 'completed' &&
        run.created > event.timestamp!
      );
    };
    const everyUnread = this.unread(accountId).filter((event) => !supersededFailure(event));
    const unreadCounts = new Map<string, { total: number; failures: number }>();
    const perChat = new Map<string, AttentionEvent[]>();
    for (const event of everyUnread) {
      const counts = unreadCounts.get(event.chatId) ?? { total: 0, failures: 0 };
      counts.total++;
      if (event.kind === 'failure') counts.failures++;
      unreadCounts.set(event.chatId, counts);
      const list = perChat.get(event.chatId);
      if (list) list.push(event);
      else perChat.set(event.chatId, [event]);
    }
    const unread: AttentionEvent[] = [];
    for (const list of perChat.values()) unread.push(...trimChatUnread(list));
    unread.sort((a, b) => a.id - b.id);
    const pending = this.pending().filter(
      (item) =>
        !(
          item.kind === 'failure' &&
          typeof item.target === 'string' &&
          item.target.startsWith('job-') &&
          this.failureSeen(account, item.target)
        ),
    );
    const group = <Item extends { chatId: string }>(items: Item[]) => {
      const map = new Map<string, Item[]>();
      for (const item of items) {
        const list = map.get(item.chatId);
        if (list) list.push(item);
        else map.set(item.chatId, [item]);
      }
      return map;
    };
    const unreadBy = group(unread),
      pendingBy = group(pending);
    const none: { kind: string }[] = [];
    const failures = allChats.flatMap((chat) => {
      const run = latestRuns.get(chat.id);
      return run &&
        ['failed', 'interrupted', 'expired'].includes(run.status) &&
        !((unreadCounts.get(chat.id)?.failures as number) > 0) &&
        !this.failureSeen(account, run.id) &&
        !this.doctorSuperseded(chat.id, run.id) &&
        !this.doctorJudged(chat.id, run.id)
        ? [
            {
              chatId: chat.id,
              kind: 'failure' as const,
              target: 'work-status',
              status: run.status,
              at: run.created,
            },
          ]
        : [];
    });
    const failuresBy = group(failures);
    const count = (list: { kind: string }[] | undefined, kind: string) =>
      (list ?? none).filter((e) => e.kind === kind).length;
    const chats: ChatAttention[] = allChats.map((chat) => {
      const counts = unreadCounts.get(chat.id),
        unreadFailures = counts?.failures ?? 0;
      const failed =
        count(failuresBy.get(chat.id), 'failure') +
        count(pendingBy.get(chat.id), 'failure') +
        unreadFailures;
      const waiting =
        count(pendingBy.get(chat.id), 'input') + count(pendingBy.get(chat.id), 'escalation');
      return {
        chatId: chat.id,
        botId: chat.botId,
        unread: counts?.total ?? 0,
        replies: (counts?.total ?? 0) - unreadFailures,
        failures: failed,
        pending: waiting,
        actionable: failed + waiting,
      };
    });
    const seeChat = (id: string) => !visibleChats || visibleChats.has(id);
    const keptReplies = new Set(
      unread.filter((e) => e.kind !== 'failure' && seeChat(e.chatId)).slice(-RESULT_ITEMS),
    );
    for (const [chatId, list] of perChat)
      if (seeChat(chatId)) {
        const first = list.find((e) => e.kind !== 'failure');
        if (first) keptReplies.add(first);
      }
    const resultsListed = unread.filter((e) => e.kind === 'failure' || keptReplies.has(e));
    let selectedUnread = unreadBy.get(selected as string) ?? [];
    if (selected && (typeof windowFirst === 'string' || Number.isSafeInteger(windowFirst))) {
      const from = (
        this.db
          .prepare(
            "SELECT MIN(id) AS id FROM attention_events WHERE chatId=? AND CAST(json_extract(messageKey,'$[0]') AS TEXT)=?",
          )
          .get(selected, String(windowFirst)) as { id: number | null } | undefined
      )?.id;
      const first =
        from == null
          ? undefined
          : everyUnread.find((event) => event.chatId === selected && event.id >= from);
      if (first && !selectedUnread.includes(first))
        selectedUnread = [...selectedUnread, first].sort((a, b) => a.id - b.id);
    }
    const received = selected
      ? (this.db
          .prepare(
            'SELECT * FROM (SELECT * FROM attention_events WHERE chatId=? ORDER BY id DESC LIMIT ?) ORDER BY id',
          )
          .all(selected, RECEIVED_PER_CHAT) as AttentionEvent[])
      : [];
    const known = new Set(received.map((e) => e.id));
    for (const event of selectedUnread) if (!known.has(event.id)) received.push(event);
    received.sort((a, b) => a.id - b.id);
    return {
      chats,
      received,
      unread: selectedUnread,
      items: [
        ...pending,
        ...failures,
        ...resultsListed.map((e) => ({
          chatId: e.chatId,
          kind: e.kind === 'failure' ? ('failure' as const) : ('result' as const),
          target: `received-${e.id}`,
          messageKey: e.messageKey,
          eventId: e.id,
          at: e.timestamp,
        })),
      ].map((item) => ({ ...item, at: Number.isFinite(item.at) ? item.at : null })),
    };
  }
  forEntries(chatId: string, entries: { id?: unknown }[]): AttentionEvent[] {
    const ids = [
      ...new Set(
        entries
          .map((entry) => entry.id)
          .filter(
            (id): id is string | number => typeof id === 'string' || Number.isSafeInteger(id),
          ),
      ),
    ];
    if (!ids.length) return [];
    return this.db
      .prepare(
        `SELECT id,chatId,messageKey,kind,timestamp FROM attention_events WHERE chatId=? AND json_extract(messageKey,'$[0]') IN (${ids.map(() => '?').join(',')}) ORDER BY id`,
      )
      .all(chatId, ...ids) as AttentionEvent[];
  }
  readThrough(
    accountId: string,
    input: ReadThroughInput,
    { chats: visibleChats = null }: { chats?: ReadonlySet<string> | null } = {},
  ) {
    if (
      !input ||
      typeof input !== 'object' ||
      Array.isArray(input) ||
      Object.keys(input).some((k) => !['through', 'chatId', 'context'].includes(k))
    )
      throw new Error('Unsupported receipt fields.');
    if (!Number.isSafeInteger(input.through) || input.through < 1)
      throw new Error('Provide the newest event ID the page showed.');
    if (input.chatId !== undefined && typeof input.chatId !== 'string')
      throw new Error('Provide a chat ID.');
    if (input.chatId !== undefined) this.store.chat(input.chatId);
    const rows = (
      this.db
        .prepare(`SELECT e.id, e.chatId FROM attention_events e LEFT JOIN attention_reads r ON r.eventId=e.id AND r.accountId=?
      WHERE e.id<=? AND e.kind<>'failure' AND r.eventId IS NULL ${input.chatId === undefined ? '' : 'AND e.chatId=?'} ORDER BY e.id`)
        .all(
          ...[accountId, input.through, ...(input.chatId === undefined ? [] : [input.chatId])],
        ) as { id: number; chatId: string }[]
    ).filter((row) => !visibleChats || visibleChats.has(row.chatId));
    const insert = this.db.prepare(
      'INSERT OR IGNORE INTO attention_reads(accountId,eventId) VALUES (?,?)',
    );
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const row of rows) insert.run(accountId, row.id);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    const cache = this.unreadCache.get(accountId);
    if (cache) for (const row of rows) cache.rows.delete(row.id);
    return { saved: true, marked: rows.length };
  }
  read(accountId: string, input: ReceiptInput) {
    if (
      !input ||
      typeof input !== 'object' ||
      Array.isArray(input) ||
      Object.keys(input).some((k) => !['chatId', 'eventIds', 'context'].includes(k))
    )
      throw new Error('Unsupported receipt fields.');
    if (
      typeof input.chatId !== 'string' ||
      !Array.isArray(input.eventIds) ||
      input.eventIds.length < 1 ||
      input.eventIds.length > 100 ||
      input.eventIds.some((id) => !Number.isSafeInteger(id) || id < 1)
    )
      throw new Error('Provide 1–100 received event IDs.');
    this.store.chat(input.chatId);
    const ids = [...new Set(input.eventIds)];
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const id of ids) {
        if (
          !this.db
            .prepare('SELECT 1 FROM attention_events WHERE id=? AND chatId=?')
            .get(id, input.chatId)
        )
          throw new Error('Receipt does not belong to this chat.');
        this.db
          .prepare('INSERT OR IGNORE INTO attention_reads(accountId,eventId) VALUES (?,?)')
          .run(accountId, id);
      }
      this.db.exec('COMMIT');
      for (const id of ids) this.unreadCache.get(accountId)?.rows.delete(id);
      return { saved: true };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}
