import type { DatabaseSync } from 'node:sqlite';

import type { Store } from '../store/index.ts';

import type {
  RecapsOptions,
  RecentNote,
  RecapRow,
  Brief,
  StoredBrief,
  BriefConversation,
  BriefMemory,
} from './recap-types.ts';

import {
  BACKGROUND_TIMEOUT_MS,
  RECAP_ENTRIES,
  recapExcerpt,
  cleanRecap,
  recapSourceCurrent,
  plain,
} from './recap-generation.ts';

import { recapsBuild, recapsPromptBlock } from './recap-brief.ts';

export { RECAP_WORDS } from './recap-generation.ts';

export { BRIEF_WORDS } from './recap-brief.ts';

export { BRIEF_MEMORIES } from './recap-brief.ts';

export { RECAP_SYSTEM_PROMPT } from './recap-generation.ts';

export type { RecapRow } from './recap-types.ts';

export type { Brief } from './recap-types.ts';

export type { RecapsOptions } from './recap-types.ts';

export { recapExcerpt } from './recap-generation.ts';

export { cleanRecap } from './recap-generation.ts';

export { createRecapGenerator } from './recap-generation.ts';

export { recapSourceCurrent } from './recap-generation.ts';

export const BRIEF_CHATS = 3;

export const BRIEF_TIMEOUT_MS = 3000;

export const IDLE_MS = 30 * 60_000;

export const SWEEP_MS = 10 * 60_000;

const SWEEP_LIMIT = 5,
  SWEEP_WINDOW_MS = 7 * 86_400_000;

const parse = (value: string): unknown => {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};

export class Recaps {
  declare store: Store;
  declare db: DatabaseSync;
  declare entries: RecapsOptions['entries'];
  declare ownerOf: RecapsOptions['ownerOf'];
  declare scopeOf: (chatId: string) => unknown;
  declare runCurrent: (chatId: string, runId: string, account: string) => boolean;
  declare model: RecapsOptions['model'];
  declare generate: RecapsOptions['generate'];
  declare memories: (botId: string, chatId: string) => RecentNote[] | null | undefined;
  declare now: () => number;
  declare timeoutMs: number;
  declare inflight: Map<string, Promise<RecapRow | null>>;
  declare pending: Map<string, Promise<Brief | null>>;
  declare preparing: Map<string, AbortController>;
  declare writers: Map<string, AbortController>;
  declare controllers: Set<AbortController>;
  declare closed: boolean;
  declare sweeping?: boolean;
  constructor(
    store: Store,
    {
      entries,
      ownerOf,
      scopeOf = ownerOf,
      runCurrent = () => true,
      model,
      generate,
      memories = () => [],
      now = Date.now,
      timeoutMs = BRIEF_TIMEOUT_MS,
    }: RecapsOptions,
  ) {
    this.store = store;
    this.db = store.db;
    Object.assign(this, {
      entries,
      ownerOf,
      scopeOf,
      runCurrent,
      model,
      generate,
      memories,
      now,
      timeoutMs,
    });
    this.inflight = new Map();
    this.pending = new Map();
    this.preparing = new Map();
    this.writers = new Map();
    this.controllers = new Set();
    this.closed = false;
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS conversation_recaps(chatId TEXT PRIMARY KEY,account TEXT NOT NULL,botId TEXT NOT NULL,upToEntryId TEXT NOT NULL,recap TEXT NOT NULL,model TEXT NOT NULL,created INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS conversation_recaps_owner ON conversation_recaps(account,botId,created);
      CREATE TABLE IF NOT EXISTS chat_briefs(chatId TEXT PRIMARY KEY,runId TEXT NOT NULL,account TEXT NOT NULL,brief TEXT NOT NULL,created INTEGER NOT NULL);`);
  }

  recap(chatId: string): RecapRow | null {
    return (
      (this.db.prepare('SELECT * FROM conversation_recaps WHERE chatId=?').get(chatId) as
        | RecapRow
        | undefined) ?? null
    );
  }

  refresh(chatId: string, { signal }: { signal?: AbortSignal } = {}): Promise<RecapRow | null> {
    if (this.closed) return Promise.resolve(null);
    const going = this.inflight.get(chatId);
    if (going) return going;
    const controller = new AbortController();
    this.writers.set(chatId, controller);
    const stop = () => controller.abort();
    signal?.addEventListener('abort', stop, { once: true });
    if (signal?.aborted) stop();
    const timer = setTimeout(stop, BACKGROUND_TIMEOUT_MS);
    timer.unref?.();
    this.controllers.add(controller);
    let stopped!: () => void;
    const aborted = new Promise<null>((resolve) => {
      stopped = () => resolve(null);
      controller.signal.addEventListener('abort', stopped, { once: true });
    });
    const promise: Promise<RecapRow | null> = Promise.race([
      controller.signal.aborted ? null : this.write(chatId, controller.signal),
      aborted,
    ])
      .catch(() => null)
      .finally(() => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', stop);
        this.controllers.delete(controller);
        if (this.writers.get(chatId) === controller) this.writers.delete(chatId);
        controller.signal.removeEventListener('abort', stopped);
        if (this.inflight.get(chatId) === promise) this.inflight.delete(chatId);
      });
    this.inflight.set(chatId, promise);
    return promise;
  }

  async write(chatId: string, signal: AbortSignal): Promise<RecapRow | null> {
    const account = this.ownerOf(chatId);
    const scope = this.scopeOf(chatId);
    if (!account) return null;
    const page = await this.entries(chatId, { order: 'descending' }, RECAP_ENTRIES);
    const upTo = page.items[0]?.id;
    if (upTo === undefined) return null;
    const stored = this.recap(chatId);
    if (stored?.upToEntryId === String(upTo) && stored.account === account) return stored;
    const excerpt = recapExcerpt(page.items);
    if (!excerpt) return null;
    const model = this.model(chatId);
    if (!model || signal.aborted || this.scopeOf(chatId) !== scope) return null;
    const recap = cleanRecap(
      await this.generate({
        provider: model.provider,
        model: model.model,
        excerpt,
        signal,
        cost: { chatId },
      }),
    );
    if (
      !recapSourceCurrent({
        closed: this.closed,
        aborted: signal.aborted,
        account,
        owner: this.ownerOf(chatId),
        scope,
        scopeNow: this.scopeOf(chatId),
      })
    )
      return null;
    const botId = this.store.chat(chatId).botId;
    this.db
      .prepare('INSERT OR REPLACE INTO conversation_recaps VALUES (?,?,?,?,?,?,?)')
      .run(
        chatId,
        account,
        botId,
        String(upTo),
        recap,
        `${model.provider ?? ''}/${model.model ?? ''}`,
        this.now(),
      );
    return this.recap(chatId);
  }

  sources(
    account: string,
    botId: string,
    chatId: string,
  ): { chatId: string; title: string; last: number }[] {
    const rows = this.db
      .prepare(`SELECT c.id AS chatId, COALESCE(NULLIF(c.title,''),b.name) AS title, MAX(r.created) AS last FROM chats c JOIN bots b ON b.id=c.botId JOIN runs r ON r.chatId=c.id
      WHERE c.botId=? AND c.parentId IS NULL AND c.id<>? GROUP BY c.id ORDER BY last DESC LIMIT 40`)
      .all(botId, chatId) as { chatId: string; title: string; last: number }[];
    return rows.filter((row) => this.ownerOf(row.chatId) === account).slice(0, BRIEF_CHATS);
  }

  prepare(
    chatId: string,
    runId: string,
    account: string | null | undefined,
  ): Promise<Brief | null> {
    if (this.closed || this.pending.has(chatId))
      return this.pending.get(chatId) ?? Promise.resolve(null);
    if (!account || this.ownerOf(chatId) !== account || !this.runCurrent(chatId, runId, account))
      return Promise.resolve(null);
    this.db.prepare('INSERT OR IGNORE INTO chat_briefs VALUES (?,?,?,?,?)').run(
      chatId,
      runId,
      account,
      JSON.stringify({
        scope: this.scopeOf(chatId),
        pending: true,
        conversations: [],
        memories: [],
      }),
      this.now(),
    );
    const controller = new AbortController();
    this.preparing.set(chatId, controller);
    const promise: Promise<Brief | null> = this.build(chatId, runId, account, controller.signal)
      .catch(() => null)
      .finally(() => {
        if (this.pending.get(chatId) === promise) this.pending.delete(chatId);
        if (this.preparing.get(chatId) === controller) this.preparing.delete(chatId);
      });
    this.pending.set(chatId, promise);
    return promise;
  }

  cancel(chatId: string): void {
    this.preparing.get(chatId)?.abort();
  }

  async stop(chatId: string): Promise<void> {
    this.writers.get(chatId)?.abort();
    this.cancel(chatId);
    await Promise.allSettled([this.inflight.get(chatId), this.pending.get(chatId)]);
  }

  build(
    chatId: string,
    runId: string,
    account: string,
    signal: AbortSignal,
  ): Promise<Brief | null> {
    return recapsBuild(this, chatId, runId, account, signal);
  }

  stored(chatId: string): Brief | null {
    const row = this.db.prepare('SELECT * FROM chat_briefs WHERE chatId=?').get(chatId) as
      | { runId: string; account: string; brief: string }
      | undefined;
    const brief = row && (parse(row.brief) as StoredBrief | null);
    return brief
      ? {
          runId: row.runId,
          account: row.account,
          scope: brief.scope,
          pending: brief.pending === true,
          conversations: brief.conversations ?? [],
          memories: brief.memories ?? [],
        }
      : null;
  }

  async forRequest(chatId: string, account: string | null | undefined) {
    await this.pending.get(chatId);
    return this.shown(chatId, account);
  }

  shown(chatId: string, account: string | null | undefined) {
    const brief = this.stored(chatId);
    if (
      !brief ||
      brief.account !== account ||
      this.ownerOf(chatId) !== account ||
      brief.scope !== this.scopeOf(chatId)
    )
      return null;
    const { botId } = this.store.chat(chatId);
    const conversations = brief.conversations
      .filter(
        (source) =>
          this.ownerOf(source.chatId) === account && source.scope === this.scopeOf(source.chatId),
      )
      .map(({ chatId, date, recap }) => {
        const source = this.store.chat(chatId);
        const title = plain(source.title || this.store.bot(source.botId).name).slice(0, 80);
        return { chatId, title, date, recap };
      });
    let notes: RecentNote[] = [];
    if (brief.memories.length) {
      try {
        notes = this.memories(botId, chatId) ?? [];
      } catch {}
    }
    const memories = brief.memories
      .filter((note) =>
        notes.some((current) => current.id === note.id && current.revision === note.revision),
      )
      .map(({ title, text }) => ({ title, text }));
    if (!conversations.length && !memories.length) return null;
    return { runId: brief.runId, conversations, memories };
  }

  promptBlock(
    brief: {
      conversations: Pick<BriefConversation, 'date' | 'title' | 'recap'>[];
      memories: Pick<BriefMemory, 'title' | 'text'>[];
    },
    timezone?: string | null,
  ): string {
    return recapsPromptBlock(brief, timezone);
  }

  async sweep(): Promise<void> {
    if (this.closed || this.sweeping) return;
    this.sweeping = true;
    try {
      const now = this.now();
      const due = this.db
        .prepare(`SELECT c.id AS chatId, MAX(r.created) AS last FROM chats c JOIN runs r ON r.chatId=c.id LEFT JOIN conversation_recaps k ON k.chatId=c.id
        WHERE c.parentId IS NULL GROUP BY c.id HAVING last<? AND last>? AND (MAX(k.created) IS NULL OR MAX(k.created)<last) AND SUM(r.status='running')=0
        ORDER BY last DESC LIMIT ?`)
        .all(now - IDLE_MS, now - SWEEP_WINDOW_MS, SWEEP_LIMIT * 4) as {
        chatId: string;
        last: number;
      }[];
      let done = 0;
      for (const row of due) {
        if (this.closed || done >= SWEEP_LIMIT) break;
        if (!this.ownerOf(row.chatId)) continue;
        if (((await this.refresh(row.chatId))?.created ?? 0) >= now) done++;
      }
    } finally {
      this.sweeping = false;
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const controller of this.controllers) controller.abort();
    for (const controller of this.preparing.values()) controller.abort();
    await Promise.allSettled([...this.inflight.values(), ...this.pending.values()]);
  }
}
