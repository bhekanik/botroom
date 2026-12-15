import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { sensitive } from '../trust/index.ts';
import type { Store } from '../store/index.ts';

export type PersonOrigin = 'user' | 'bot' | 'meeting';

export type PersonCard = {
  id: string;
  displayName: string;
  aliases: string[];
  relationship: string;
  notes: string;
  origin: PersonOrigin;
  mentionCount: number;
  firstMentionedAt: number;
  lastMentionedAt: number;
  updatedAt: number;
};

export type PersonUpsertInput = {
  id?: string | undefined;
  displayName: string;
  aliases?: string[] | undefined;
  relationship?: string | undefined;
  notes?: string | undefined;
  origin?: PersonOrigin | undefined;
  botId?: string | null | undefined;
  chatId?: string | null | undefined;
};

type PersonRow = {
  id: string;
  account: string;
  displayName: string;
  aliases: string;
  relationship: string;
  notes: string;
  origin: string;
  botId: string | null;
  chatId: string | null;
  mentionCount: number;
  firstMentionedAt: number;
  lastMentionedAt: number;
  updatedAt: number;
};

export const PEOPLE_LIMITS = Object.freeze({
  displayName: 80,
  alias: 60,
  aliases: 20,
  relationship: 80,
  notes: 2000,
  cards: 300,
});

const ACCOUNT = /^(?:owner|account:.{1,200})$/;

export class PeopleInputError extends Error {}

const fail: (message: string) => never = (message) => {
  throw new PeopleInputError(message);
};

function cleanLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function cleanNotes(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim();
}

function norm(value: string): string {
  return cleanLine(value).toLowerCase();
}

function parseAliases(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string' && item.trim() !== '');
  } catch {
    return [];
  }
}

function dedupeAliases(displayName: string, values: string[], origin: PersonOrigin): string[] {
  const seen = new Set<string>([norm(displayName)]);
  const out: string[] = [];
  for (const raw of values) {
    const value = cleanLine(raw);
    const cleaned = origin === 'user' ? value : value.slice(0, PEOPLE_LIMITS.alias);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    if (cleaned.length > PEOPLE_LIMITS.alias)
      fail(
        `Keep the longer name as the main name. An alias can have at most ${PEOPLE_LIMITS.alias} characters.`,
      );
    if (out.length >= PEOPLE_LIMITS.aliases)
      fail(
        `Remove an alias first. A person can have at most ${PEOPLE_LIMITS.aliases} aliases, including previous names.`,
      );
    seen.add(key);
    out.push(cleaned);
    if (origin !== 'user' && out.length >= PEOPLE_LIMITS.aliases) break;
  }
  return out;
}

function mergeNotes(existing: string, incoming: string, origin: PersonOrigin): string {
  const next = cleanNotes(incoming);
  if (!next) return existing;
  if (!existing) return next;
  if (existing.toLowerCase().includes(next.toLowerCase())) return existing;
  const combined = `${existing}\n${next}`;
  if (combined.length <= PEOPLE_LIMITS.notes) return combined;
  if (origin === 'user')
    fail(
      `Shorten the notes first. Together they can have at most ${PEOPLE_LIMITS.notes} characters, including the line break between them.`,
    );
  return combined.slice(combined.length - PEOPLE_LIMITS.notes);
}

function rowToCard(row: PersonRow): PersonCard {
  const origin: PersonOrigin =
    row.origin === 'bot' || row.origin === 'meeting' ? row.origin : 'user';
  return {
    id: row.id,
    displayName: row.displayName,
    aliases: parseAliases(row.aliases),
    relationship: row.relationship,
    notes: row.notes,
    origin,
    mentionCount: row.mentionCount,
    firstMentionedAt: row.firstMentionedAt,
    lastMentionedAt: row.lastMentionedAt,
    updatedAt: row.updatedAt,
  };
}

function relationshipConflict(existing: string, incoming: string): boolean {
  const a = norm(existing);
  const b = norm(incoming);
  if (!a || !b) return false;
  if (a === b || a.includes(b) || b.includes(a)) return false;
  return true;
}

export class PeopleStore {
  declare db: DatabaseSync;
  declare now: () => number;

  constructor(store: Store, { now = Date.now }: { now?: () => number } = {}) {
    this.db = store.db;
    this.now = now;
    this.db.exec(`CREATE TABLE IF NOT EXISTS people(
      id TEXT PRIMARY KEY,
      account TEXT NOT NULL,
      displayName TEXT NOT NULL,
      aliases TEXT NOT NULL,
      relationship TEXT NOT NULL,
      notes TEXT NOT NULL,
      origin TEXT NOT NULL,
      botId TEXT,
      chatId TEXT,
      mentionCount INTEGER NOT NULL,
      firstMentionedAt INTEGER NOT NULL,
      lastMentionedAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS people_account ON people(account, lastMentionedAt DESC);`);
  }

  account(value: unknown): string {
    if (typeof value !== 'string' || !ACCOUNT.test(value)) fail('Signed-in account is missing.');
    return value;
  }

  private assertSafeText(text: string): void {
    if (text && sensitive(text)) {
      fail(
        'That looks like a password or key. Keep secrets in Settings → Safety → Keys and passwords, not in People.',
      );
    }
  }

  list(accountInput: string, query?: string): PersonCard[] {
    const account = this.account(accountInput);
    const rows = this.db
      .prepare('SELECT * FROM people WHERE account=? ORDER BY lastMentionedAt DESC, updatedAt DESC')
      .all(account) as PersonRow[];
    const cards = rows.map(rowToCard);
    const q = query ? norm(query) : '';
    if (!q) return cards;
    return this.rankMatches(cards, q);
  }

  lookup(accountInput: string, query: string): PersonCard[] {
    return this.list(accountInput, query).slice(0, 12);
  }

  get(accountInput: string, id: string): PersonCard | null {
    const account = this.account(accountInput);
    const row = this.db
      .prepare('SELECT * FROM people WHERE id=? AND account=?')
      .get(id, account) as PersonRow | undefined;
    return row ? rowToCard(row) : null;
  }

  changeKey(accountInput: string): string {
    const account = this.account(accountInput);
    const row = this.db
      .prepare(
        'SELECT COUNT(*) AS count, COALESCE(MAX(updatedAt), 0) AS latest FROM people WHERE account=?',
      )
      .get(account) as { count: number; latest: number } | undefined;
    return `${row?.count ?? 0}:${row?.latest ?? 0}`;
  }

  upsert(accountInput: string, input: PersonUpsertInput): { person: PersonCard; created: boolean } {
    const account = this.account(accountInput);
    const displayName = cleanLine(input.displayName ?? '');
    if (!displayName) fail('Give the person a name.');
    if (displayName.length > PEOPLE_LIMITS.displayName)
      fail(`Limit the name to ${PEOPLE_LIMITS.displayName} characters.`);
    const relationship = cleanLine(input.relationship ?? '');
    if (relationship.length > PEOPLE_LIMITS.relationship)
      fail(`Limit the relationship to ${PEOPLE_LIMITS.relationship} characters.`);
    const notes = cleanNotes(input.notes ?? '');
    if (notes.length > PEOPLE_LIMITS.notes)
      fail(`Limit notes to ${PEOPLE_LIMITS.notes} characters.`);
    const rawAliases = (input.aliases ?? []).map((item) => cleanLine(item)).filter(Boolean);
    this.assertSafeText([displayName, relationship, notes, ...rawAliases].join(' '));

    const at = this.now();
    const origin: PersonOrigin = input.origin ?? 'user';

    if (input.id) {
      const existingRow = this.db
        .prepare('SELECT * FROM people WHERE id=? AND account=?')
        .get(input.id, account) as PersonRow | undefined;
      if (!existingRow) fail('Person not found.');
      const existing = rowToCard(existingRow);
      const renamedAlias =
        norm(existing.displayName) !== norm(displayName) ? [existing.displayName] : [];
      const aliases = dedupeAliases(
        displayName,
        [...(input.aliases !== undefined ? rawAliases : existing.aliases), ...renamedAlias],
        origin,
      );
      const nextRelationship =
        input.relationship !== undefined ? relationship : existing.relationship;
      const nextNotes = input.notes !== undefined ? notes : existing.notes;
      this.db
        .prepare(
          'UPDATE people SET displayName=?, aliases=?, relationship=?, notes=?, lastMentionedAt=?, updatedAt=? WHERE id=? AND account=?',
        )
        .run(
          displayName,
          JSON.stringify(aliases),
          nextRelationship,
          nextNotes,
          at,
          at,
          existing.id,
          account,
        );
      return { person: this.get(account, existing.id)!, created: false };
    }

    const candidates = this.list(account);
    const targetKey = norm(displayName);
    const matched = candidates.find((card) => {
      const names = [card.displayName, ...card.aliases].map(norm);
      if (!names.includes(targetKey)) return false;
      if (relationshipConflict(card.relationship, relationship)) return false;
      return true;
    });

    if (matched) {
      const aliases = dedupeAliases(
        matched.displayName,
        [
          ...matched.aliases,
          ...(norm(matched.displayName) !== targetKey ? [displayName] : []),
          ...rawAliases,
        ],
        origin,
      );
      const nextRelationship = relationship || matched.relationship;
      const nextNotes = mergeNotes(matched.notes, notes, origin);
      this.db
        .prepare(
          'UPDATE people SET aliases=?, relationship=?, notes=?, mentionCount=mentionCount+1, lastMentionedAt=?, updatedAt=? WHERE id=? AND account=?',
        )
        .run(JSON.stringify(aliases), nextRelationship, nextNotes, at, at, matched.id, account);
      return { person: this.get(account, matched.id)!, created: false };
    }

    if (candidates.length >= PEOPLE_LIMITS.cards) {
      fail(`You can keep up to ${PEOPLE_LIMITS.cards} people cards. Merge or forget one first.`);
    }

    const id = randomUUID();
    const aliases = dedupeAliases(displayName, rawAliases, origin);
    this.db
      .prepare(
        `INSERT INTO people(id, account, displayName, aliases, relationship, notes, origin, botId, chatId, mentionCount, firstMentionedAt, lastMentionedAt, updatedAt)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        id,
        account,
        displayName,
        JSON.stringify(aliases),
        relationship,
        notes,
        origin,
        input.botId ?? null,
        input.chatId ?? null,
        1,
        at,
        at,
        at,
      );
    return { person: this.get(account, id)!, created: true };
  }

  merge(accountInput: string, sourceId: string, targetId: string): PersonCard {
    const account = this.account(accountInput);
    if (sourceId === targetId) fail('Choose two different people to merge.');
    this.db.exec('SAVEPOINT merge_people');
    try {
      const source = this.get(account, sourceId);
      const target = this.get(account, targetId);
      if (!source || !target) fail('Person not found.');
      const aliases = dedupeAliases(
        target.displayName,
        [...target.aliases, source.displayName, ...source.aliases],
        'user',
      );
      const relationship = target.relationship || source.relationship;
      const notes = mergeNotes(target.notes, source.notes, 'user');
      const mentionCount = target.mentionCount + source.mentionCount;
      const firstMentionedAt = Math.min(target.firstMentionedAt, source.firstMentionedAt);
      const lastMentionedAt = Math.max(target.lastMentionedAt, source.lastMentionedAt);
      const at = this.now();
      const updated = this.db
        .prepare(
          'UPDATE people SET aliases=?, relationship=?, notes=?, mentionCount=?, firstMentionedAt=?, lastMentionedAt=?, updatedAt=? WHERE id=? AND account=?',
        )
        .run(
          JSON.stringify(aliases),
          relationship,
          notes,
          mentionCount,
          firstMentionedAt,
          lastMentionedAt,
          at,
          target.id,
          account,
        );
      if (!updated.changes) fail('Person not found.');
      this.remove(account, source.id);
      const merged = this.get(account, target.id);
      if (!merged) fail('Person not found.');
      this.db.exec('RELEASE merge_people');
      return merged;
    } catch (error) {
      this.db.exec('ROLLBACK TO merge_people; RELEASE merge_people');
      throw error;
    }
  }

  remove(accountInput: string, id: string): { id: string; deleted: boolean } {
    const account = this.account(accountInput);
    const result = this.db.prepare('DELETE FROM people WHERE id=? AND account=?').run(id, account);
    if (!result.changes) fail('Person not found.');
    return { id, deleted: true };
  }

  promptBlock(accountInput: string): string | null {
    const cards = this.list(accountInput).slice(0, 15);
    if (!cards.length) return null;
    const lines: string[] = ['People in their life (shared across their bots):'];
    let chars = lines[0]!.length;
    for (const card of cards) {
      const meta: string[] = [];
      if (card.relationship) meta.push(card.relationship);
      if (card.aliases.length) meta.push(`aka ${card.aliases.slice(0, 3).join(', ')}`);
      const head = meta.length ? `${card.displayName} (${meta.join('; ')})` : card.displayName;
      const summary = card.notes ? `: ${cleanLine(card.notes).slice(0, 140)}` : '';
      const line = `- ${head}${summary}`;
      if (chars + line.length + 1 > 1600) break;
      lines.push(line);
      chars += line.length + 1;
    }
    return lines.join('\n');
  }

  private rankMatches(cards: PersonCard[], query: string): PersonCard[] {
    const scored: { card: PersonCard; score: number }[] = [];
    for (const card of cards) {
      const name = norm(card.displayName);
      const aliases = card.aliases.map(norm);
      const rel = norm(card.relationship);
      const notes = norm(card.notes);
      let score = 0;
      if (name === query || aliases.includes(query)) score = 100;
      else if (rel === query) score = 80;
      else if (name.includes(query) || aliases.some((a) => a.includes(query))) score = 60;
      else if (rel.includes(query)) score = 50;
      else if (notes.includes(query)) score = 30;
      if (score > 0) scored.push({ card, score });
    }
    scored.sort((a, b) => b.score - a.score || b.card.lastMentionedAt - a.card.lastMentionedAt);
    return scored.map((item) => item.card);
  }
}
