import { randomUUID } from 'node:crypto';
import { sensitive } from '../trust/index.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { Store } from '../store/index.ts';
import type { Privacy } from '../access/index.ts';
import {
  createCorrectionTables,
  earlierByEntry,
  earlierOf,
  forgetEntry,
  forgottenFromNote,
  saveEarlier,
  wasRemovedOrReplaced,
  type Earlier,
} from './about-you-corrections.ts';
import { aboutYouMarkdown, aboutYouPromptBlock } from './about-you-text.ts';

export const ABOUT_YOU_CATEGORIES = Object.freeze([
  'basics',
  'family',
  'relationships',
  'health',
  'faith',
  'finances',
  'work',
  'home',
  'food',
  'interests',
  'preferences',
  'other',
]);
export const SENSITIVE_CATEGORIES = Object.freeze(['health', 'faith', 'finances', 'relationships']);
export const ABOUT_YOU_LIMITS = Object.freeze({ text: 300, quote: 1000, entries: 300 });
const BOT_ORIGINS = Object.freeze(['chat', 'dream', 'helper', 'stated', 'note']);

const aboutYouState = (row: AboutYouRow): AboutYouState =>
  row.forgottenAt !== null ? 'forgotten' : row.removedAt === null ? 'active' : 'removed';
export const aboutYouTransitions = Object.freeze({
  update: Object.freeze({ from: Object.freeze(['active']), to: 'active' }),
  remove: Object.freeze({ from: Object.freeze(['active']), to: 'removed' }),
  restore: Object.freeze({ from: Object.freeze(['removed']), to: 'active' }),
  forget: Object.freeze({ from: Object.freeze(['active', 'removed']), to: 'forgotten' }),
});

export type AboutYouState = (typeof aboutYouTransitions)[keyof typeof aboutYouTransitions]['to'];
type AboutYouRow = {
  id: string;
  account: string;
  text: string;
  category: string;
  pinned: number;
  origin: string;
  botId: string | null;
  chatId: string | null;
  entryId: string | null;
  created: number;
  confirmed: number;
  removedAt: number | null;
  revision: number;
  quote: string | null;
  forgottenAt: number | null;
  noteId: string | null;
  noteRevision: number | null;
};
export type AboutYouEntry = {
  id: string;
  text: string;
  category: string;
  sensitive: boolean;
  pinned: boolean;
  origin: string;
  botId: string | null;
  chatId: string | null;
  entryId: string | null;
  created: number;
  confirmed: number;
  revision: number;
  removed: boolean;
  forgotten: boolean;
  quote: string | null;
  earlier: Earlier[];
};
export type AboutYouUse = { used: boolean; reason: string | null };
type NewEntry = {
  text: string;
  category: string;
  origin: string;
  botId?: string | null;
  chatId?: string | null;
  entryId?: string | number | null;
  quote?: string | null;
  note?: { id: string; revision: number } | null;
};

const ACCOUNT = /^(?:owner|account:.{1,200})$/;
const ACTION_ID = /^[A-Za-z0-9_-]{8,80}$/;
const fail: (message: string) => never = (message) => {
  throw new Error(message);
};

function plain(
  value: unknown,
  keys: string[],
  label: string,
): asserts value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Object.keys(value).some((k) => !keys.includes(k))
  )
    fail(`Unsupported ${label} fields.`);
}
export function oneLine(value: unknown): string {
  return String(value).replace(/\s+/g, ' ').trim();
}
function entryText(value: unknown): string {
  if (typeof value !== 'string') fail('Write what to remember as text.');
  const text = oneLine(value);
  if (!text) fail('Write what to remember.');
  if (text.length > ABOUT_YOU_LIMITS.text)
    fail(`Keep it under ${ABOUT_YOU_LIMITS.text} characters.`);
  if (sensitive(text))
    fail(
      'That looks like a password or key. Keep secrets in Settings → Safety → Keys and passwords, not in About you.',
    );
  return text;
}
function category(value: unknown): string {
  if (value === undefined) return 'other';
  if (typeof value !== 'string' || !ABOUT_YOU_CATEGORIES.includes(value))
    fail(`Choose a category: ${ABOUT_YOU_CATEGORIES.join(', ')}.`);
  return value;
}
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export class AboutYou {
  declare store: Store;
  declare db: DatabaseSync;
  declare now: () => number;
  declare privacy: Pick<Privacy, 'rootOf' | 'isGroupChat' | 'chatAudience'> | null;
  constructor(store: Store, { now = Date.now }: { now?: () => number } = {}) {
    this.store = store;
    this.db = store.db;
    this.now = now;
    this.privacy = null;
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS about_you(id TEXT PRIMARY KEY, account TEXT NOT NULL, text TEXT NOT NULL, category TEXT NOT NULL, pinned INTEGER NOT NULL,
        origin TEXT NOT NULL, botId TEXT, chatId TEXT, entryId TEXT, created INTEGER NOT NULL, confirmed INTEGER NOT NULL, removedAt INTEGER, revision INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS about_you_account ON about_you(account);
      CREATE TABLE IF NOT EXISTS about_you_settings(account TEXT PRIMARY KEY, enabled INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS about_you_actions(account TEXT NOT NULL, actionId TEXT NOT NULL, fingerprint TEXT NOT NULL, result TEXT NOT NULL, PRIMARY KEY(account, actionId));`);
    createCorrectionTables(this.db);
  }

  account(value: unknown): string {
    if (typeof value !== 'string' || !ACCOUNT.test(value)) fail('Signed-in account is missing.');
    return value;
  }
  enabled(account: string): boolean {
    return (
      (
        this.db.prepare('SELECT enabled FROM about_you_settings WHERE account=?').get(account) as
          | { enabled: number }
          | undefined
      )?.enabled !== 0
    );
  }
  setEnabled(account: string, input: unknown) {
    this.account(account);
    plain(input, ['enabled'], 'About you setting');
    if (typeof input.enabled !== 'boolean') fail('Choose on or off.');
    this.db
      .prepare(
        'INSERT INTO about_you_settings VALUES (?,?) ON CONFLICT(account) DO UPDATE SET enabled=excluded.enabled',
      )
      .run(account, input.enabled ? 1 : 0);
    return this.view(account);
  }

  row(account: string, id: unknown): AboutYouRow {
    const row =
      typeof id === 'string'
        ? (this.db.prepare('SELECT * FROM about_you WHERE id=? AND account=?').get(id, account) as
            | AboutYouRow
            | undefined)
        : undefined;
    if (!row) fail('That isn’t in About you any more.');
    return row;
  }
  present(row: AboutYouRow, earlier = earlierOf(this.db, row.id)): AboutYouEntry {
    return {
      id: row.id,
      text: row.text,
      category: row.category,
      sensitive: SENSITIVE_CATEGORIES.includes(row.category),
      pinned: row.pinned === 1,
      origin: row.origin,
      botId: row.botId,
      chatId: row.chatId,
      entryId: row.entryId,
      created: row.created,
      confirmed: row.confirmed,
      revision: row.revision,
      removed: row.removedAt !== null,
      forgotten: row.forgottenAt !== null,
      quote: row.quote,
      earlier,
    };
  }
  active(account: string): AboutYouRow[] {
    return this.db
      .prepare('SELECT * FROM about_you WHERE account=? AND removedAt IS NULL')
      .all(account) as AboutYouRow[];
  }
  ordered(account: string): AboutYouRow[] {
    return this.active(account).sort(
      (a, b) => b.pinned - a.pinned || b.confirmed - a.confirmed || (a.id < b.id ? -1 : 1),
    );
  }
  view(account: string) {
    this.account(account);
    const earlier = earlierByEntry(this.db, account);
    return {
      enabled: this.enabled(account),
      categories: ABOUT_YOU_CATEGORIES,
      sensitiveCategories: SENSITIVE_CATEGORIES,
      limits: ABOUT_YOU_LIMITS,
      entries: this.ordered(account).map((row) => this.present(row, earlier.get(row.id) ?? [])),
    };
  }

  once<Result>(
    account: string,
    actionId: unknown,
    fingerprint: string,
    change: () => Result,
  ): Result {
    if (actionId === undefined) return change();
    if (typeof actionId !== 'string' || !ACTION_ID.test(actionId))
      fail('Provide a bounded action ID.');
    const prior = this.db
      .prepare('SELECT * FROM about_you_actions WHERE account=? AND actionId=?')
      .get(account, actionId) as { fingerprint: string; result: string } | undefined;
    if (prior) {
      if (prior.fingerprint !== fingerprint) fail('This change was different on retry.');
      return JSON.parse(prior.result) as Result;
    }
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = change();
      this.db
        .prepare('INSERT INTO about_you_actions VALUES (?,?,?,?)')
        .run(account, actionId, fingerprint, JSON.stringify(result));
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK');
      throw error;
    }
  }

  insert(
    account: string,
    {
      text,
      category: cat,
      origin,
      botId = null,
      chatId = null,
      entryId = null,
      quote = null,
      note = null,
    }: NewEntry,
  ): AboutYouEntry & { existing?: boolean } {
    const active = this.active(account);
    const existing = active.find((row) => same(row.text, text));
    const at = this.now();
    if (existing) {
      this.db
        .prepare('UPDATE about_you SET confirmed=?, revision=revision+1 WHERE id=?')
        .run(at, existing.id);
      return { ...this.present(this.row(account, existing.id)), existing: true };
    }
    if (
      origin !== 'manual' &&
      (wasRemovedOrReplaced(this.db, account, text) || forgottenFromNote(this.db, account, note))
    )
      fail('That entry was removed from About you. Only the person can add it again.');
    if (active.length >= ABOUT_YOU_LIMITS.entries)
      fail(
        `About you holds up to ${ABOUT_YOU_LIMITS.entries} things. Remove some in Settings → About you first.`,
      );
    const id = randomUUID();
    this.db
      .prepare(
        'INSERT INTO about_you(id, account, text, category, pinned, origin, botId, chatId, entryId, created, confirmed, removedAt, revision, quote, noteId, noteRevision) VALUES (?,?,?,?,0,?,?,?,?,?,?,NULL,1,?,?,?)',
      )
      .run(
        id,
        account,
        text,
        cat,
        origin,
        botId,
        chatId,
        entryId === null ? null : String(entryId),
        at,
        at,
        quote,
        note?.id ?? null,
        note?.revision ?? null,
      );
    return this.present(this.row(account, id));
  }
  add(account: string, input: unknown) {
    this.account(account);
    plain(input, ['text', 'category', 'actionId'], 'About you');
    const text = entryText(input.text),
      cat = category(input.category);
    return this.once(account, input.actionId, JSON.stringify(['add', text, cat]), () =>
      this.insert(account, { text, category: cat, origin: 'manual' }),
    );
  }
  remember(
    account: string,
    {
      text,
      category: cat,
      origin = 'chat',
      botId,
      chatId,
      entryId,
      quote,
      note,
    }: {
      text: unknown;
      category?: unknown;
      origin?: string;
      botId?: string;
      chatId?: string;
      entryId?: string | number;
      quote?: string;
      note?: { id: string; revision: number };
    },
  ) {
    this.account(account);
    if (!BOT_ORIGINS.includes(origin)) fail('Unknown About you origin.');
    if ((origin === 'note') !== (note !== undefined))
      fail('Only a line promoted from a note names its note.');
    return this.insert(account, {
      text: entryText(text),
      category: category(cat),
      origin,
      botId,
      chatId,
      entryId,
      quote: typeof quote === 'string' ? oneLine(quote).slice(0, ABOUT_YOU_LIMITS.quote) : null,
      note: note ?? null,
    });
  }
  update(account: string, input: unknown) {
    this.account(account);
    plain(input, ['id', 'expectedRevision', 'text', 'category', 'pinned', 'actionId'], 'About you');
    const row = this.row(account, input.id);
    if (
      !aboutYouTransitions.update.from.includes(aboutYouState(row)) ||
      row.revision !== input.expectedRevision
    )
      fail('This changed since you opened it. Reopen About you and try again.');
    const text = input.text === undefined ? row.text : entryText(input.text);
    const cat = input.category === undefined ? row.category : category(input.category);
    if (input.pinned !== undefined && typeof input.pinned !== 'boolean')
      fail('Choose pinned or not.');
    const pinned = input.pinned === undefined ? row.pinned : input.pinned ? 1 : 0;
    if (
      text !== row.text &&
      this.active(account).some((other) => other.id !== row.id && same(other.text, text))
    )
      fail('That’s already in About you.');
    return this.once(
      account,
      input.actionId,
      JSON.stringify(['update', row.id, row.revision, text, cat, pinned]),
      () => {
        const reworded = text !== row.text;
        if (reworded) saveEarlier(this.db, row, this.now());
        this.db
          .prepare(
            'UPDATE about_you SET text=?, category=?, pinned=?, confirmed=?, quote=?, revision=revision+1 WHERE id=?',
          )
          .run(
            text,
            cat,
            pinned,
            reworded || cat !== row.category ? this.now() : row.confirmed,
            text === row.text ? row.quote : null,
            row.id,
          );
        return this.present(this.row(account, row.id));
      },
    );
  }
  remove(account: string, input: unknown) {
    this.account(account);
    plain(input, ['id', 'expectedRevision'], 'About you');
    const row = this.row(account, input.id);
    if (!aboutYouTransitions.remove.from.includes(aboutYouState(row))) return this.present(row);
    if (row.revision !== input.expectedRevision)
      fail('This changed since you opened it. Reopen About you and try again.');
    this.db
      .prepare('UPDATE about_you SET removedAt=?, revision=revision+1 WHERE id=?')
      .run(this.now(), row.id);
    return this.present(this.row(account, row.id));
  }
  restore(account: string, input: unknown) {
    this.account(account);
    plain(input, ['id', 'expectedRevision'], 'About you');
    const row = this.row(account, input.id);
    if (!aboutYouTransitions.restore.from.includes(aboutYouState(row))) return this.present(row);
    if (row.revision !== input.expectedRevision)
      fail('This changed since it was removed. Reopen About you.');
    if (this.active(account).some((other) => same(other.text, row.text)))
      fail('That’s already back in About you.');
    if (this.active(account).length >= ABOUT_YOU_LIMITS.entries)
      fail(`About you holds up to ${ABOUT_YOU_LIMITS.entries} things.`);
    this.db
      .prepare('UPDATE about_you SET removedAt=NULL, revision=revision+1 WHERE id=?')
      .run(row.id);
    return this.present(this.row(account, row.id));
  }
  forget(account: string, input: unknown) {
    this.account(account);
    plain(input, ['id', 'expectedRevision'], 'About you');
    const row = this.row(account, input.id);
    if (!aboutYouTransitions.forget.from.includes(aboutYouState(row))) return this.present(row);
    if (row.revision !== input.expectedRevision)
      fail('This changed since you opened it. Reopen About you and try again.');
    forgetEntry(this.db, row, this.now());
    return this.present(this.row(account, row.id));
  }
  savedIn(account: string, chatId: unknown): AboutYouEntry[] {
    if (typeof chatId !== 'string') return [];
    return (
      this.db
        .prepare(
          "SELECT * FROM about_you WHERE account=? AND chatId=? AND origin IN ('chat','dream','helper') ORDER BY created",
        )
        .all(account, chatId) as AboutYouRow[]
    ).map((row) => this.present(row));
  }

  applies(chatId: unknown, account: unknown): AboutYouUse {
    if (
      typeof account !== 'string' ||
      !ACCOUNT.test(account) ||
      typeof chatId !== 'string' ||
      !this.privacy
    )
      return { used: false, reason: 'unknown' };
    const root = this.privacy.rootOf(chatId);
    if (!root) return { used: false, reason: 'unknown' };
    if (this.privacy.isGroupChat(root)) return { used: false, reason: 'group' };
    const audience = this.privacy.chatAudience(chatId);
    if (audience.size !== 1 || !audience.has(account)) return { used: false, reason: 'shared' };
    if (!this.enabled(account)) return { used: false, reason: 'off' };
    return { used: true, reason: null };
  }

  promptBlock(account: string, name?: unknown): string {
    return aboutYouPromptBlock(this.ordered(account), name);
  }

  exportMarkdown(account: string, name?: unknown): string {
    this.account(account);
    return aboutYouMarkdown(
      this.ordered(account),
      typeof name === 'string' && oneLine(name) ? oneLine(name) : null,
      ABOUT_YOU_CATEGORIES,
      SENSITIVE_CATEGORIES,
    );
  }
}
