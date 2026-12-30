import type { DatabaseSync } from 'node:sqlite';
import { WORKSPACE_OWNER } from './principal.ts';
import { batchedLookups, rowLookups } from './privacy-lookups.ts';
import type { PrivacyChatRow, PrivacyGroups, PrivacyLookups } from './privacy-lookups.ts';

export const SHARE_SUBJECTS = Object.freeze({
  bot: Object.freeze({ table: 'bot_shares', column: 'botId' }),
});
export const shareEffect = (existed: boolean, shared: boolean): 'none' | 'add' | 'remove' =>
  shared === existed ? 'none' : shared ? 'add' : 'remove';

const valid = (account: unknown): account is string =>
  account === WORKSPACE_OWNER ||
  (typeof account === 'string' && /^account:.{1,200}$/.test(account));

export type ShareSubject = keyof typeof SHARE_SUBJECTS;
export interface ShareResult {
  subject: ShareSubject;
  id: string | null;
  person: string;
  shared: boolean;
  changed: boolean;
}
export type SharingAuditRow = {
  id: number;
  at: number;
  actor: string;
  subject: string;
  subjectId: string;
  action: string;
  person: string | null;
};
interface DelegationRow {
  id: string;
  parentId?: string | null;
  botId: string;
  lineage: string | string[];
}
type ChatRow = PrivacyChatRow;
export type VisibleIds = { bots: Set<string>; chats: Set<string> };
interface SourcedNote {
  botId: string;
  sources?: { chatId?: unknown }[] | null;
}
interface PrivacyStore {
  db: DatabaseSync;
  reads?: { memo<Value>(key: string, load: () => Value): Value | undefined };
  thread(chatId: string): { kind?: unknown } | null | undefined;
  chat(chatId: string): DelegationRow;
}

export class Privacy {
  declare store: PrivacyStore;
  declare db: DatabaseSync;
  declare now: () => number;
  declare groups?: PrivacyGroups;
  declare rows: PrivacyLookups;
  constructor(store: PrivacyStore, { now = Date.now }: { now?: () => number } = {}) {
    this.store = store;
    this.db = store.db;
    this.now = now;
    this.rows = rowLookups(this);
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS bot_owners (botId TEXT PRIMARY KEY, account TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS bot_shares (botId TEXT NOT NULL, account TEXT NOT NULL, by TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(botId, account));
      CREATE TABLE IF NOT EXISTS chat_owners (chatId TEXT PRIMARY KEY, account TEXT NOT NULL, created INTEGER NOT NULL);
      DROP TABLE IF EXISTS chat_shares;
      CREATE TABLE IF NOT EXISTS privacy_migration (id INTEGER PRIMARY KEY CHECK(id=1), completed INTEGER NOT NULL);
      -- Who shared what with whom, and who took it back. Append-only, like cost_events.
      CREATE TABLE IF NOT EXISTS sharing_audit (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL, subject TEXT NOT NULL, subjectId TEXT NOT NULL, action TEXT NOT NULL, person TEXT, detail TEXT);
      CREATE TRIGGER IF NOT EXISTS sharing_audit_no_update BEFORE UPDATE ON sharing_audit BEGIN SELECT RAISE(ABORT, 'sharing_audit is append-only'); END;
      CREATE TRIGGER IF NOT EXISTS sharing_audit_no_delete BEFORE DELETE ON sharing_audit BEGIN SELECT RAISE(ABORT, 'sharing_audit is append-only'); END;
      CREATE TABLE IF NOT EXISTS sharing_actions (actionId TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, result TEXT NOT NULL);`);
  }

  migrate(): void {
    const hasRequesters = !!this.db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='run_requesters'")
      .get();
    const firstRequester = hasRequesters
      ? this.db.prepare(
          'SELECT q.account FROM runs r JOIN run_requesters q ON q.rootRunId = r.id WHERE r.chatId = ? AND r.rootRunId = r.id ORDER BY r.created, r.rowid LIMIT 1',
        )
      : null;
    const now = this.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const { id } of this.db
        .prepare(
          'SELECT id FROM chats WHERE parentId IS NULL AND id NOT IN (SELECT chatId FROM chat_owners)',
        )
        .all() as { id: string }[]) {
        const recorded = firstRequester?.get(id)?.account;
        this.db
          .prepare('INSERT OR IGNORE INTO chat_owners VALUES (?,?,?)')
          .run(id, valid(recorded) ? recorded : WORKSPACE_OWNER, now);
      }
      this.db
        .prepare(
          'INSERT OR IGNORE INTO bot_owners SELECT id, ?, ? FROM bots WHERE id NOT IN (SELECT botId FROM bot_owners)',
        )
        .run(WORKSPACE_OWNER, now);
      if (!this.db.prepare('SELECT 1 FROM privacy_migration WHERE id=1').get()) {
        const uses = this.db
          .prepare(`SELECT DISTINCT c.botId, o.account FROM chats c
          JOIN chat_owners o ON o.chatId = c.rootId JOIN bot_owners b ON b.botId = c.botId WHERE o.account != b.account`)
          .all() as { botId: string; account: string }[];
        for (const use of uses)
          this.db
            .prepare("INSERT OR IGNORE INTO bot_shares VALUES (?,?,'migration',?)")
            .run(use.botId, use.account, now);
        this.db.prepare('INSERT INTO privacy_migration VALUES (1,?)').run(now);
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  recordBot(botId: string, account: unknown = WORKSPACE_OWNER): void {
    this.db
      .prepare('INSERT OR IGNORE INTO bot_owners VALUES (?,?,?)')
      .run(botId, valid(account) ? account : WORKSPACE_OWNER, this.now());
  }
  recordChat(chatId: string, account: unknown = WORKSPACE_OWNER): void {
    this.db
      .prepare('INSERT OR IGNORE INTO chat_owners VALUES (?,?,?)')
      .run(chatId, valid(account) ? account : WORKSPACE_OWNER, this.now());
  }

  view(): Privacy {
    const view = Object.create(this) as Privacy;
    view.rows = batchedLookups(this);
    return view;
  }
  get lookups(): PrivacyLookups {
    return this.store.reads?.memo('privacy', () => batchedLookups(this)) ?? this.rows;
  }

  botOwner(botId: string): string {
    return this.lookups.botOwner(botId) ?? WORKSPACE_OWNER;
  }
  ownsBot(account: string, botId: string): boolean {
    return this.botOwner(botId) === account;
  }
  botAudience(botId: string): Set<string> {
    return new Set([this.botOwner(botId), ...this.lookups.botShares(botId)]);
  }
  canSeeBot(account: string, botId: unknown): boolean {
    if (botId === '*') return typeof account === 'string' && account.length > 0;
    return (
      typeof botId === 'string' &&
      this.lookups.botExists(botId) &&
      this.botAudience(botId).has(account)
    );
  }

  rootOf(chatId: unknown): string | null {
    return typeof chatId === 'string' ? (this.lookups.rootOf(chatId) ?? null) : null;
  }
  chatOwner(chatId: unknown): string {
    const root = this.rootOf(chatId);
    return (root && this.lookups.chatOwner(root)) || WORKSPACE_OWNER;
  }
  delegatesOf(row: DelegationRow | null | undefined): string[] {
    if (!row || row.parentId === null || row.parentId === undefined) return [];
    if (this.lookups.threadKind(row.id) === 'task') {
      const parent = this.lookups.chat(row.parentId);
      if (!parent) throw new Error('Chat not found.');
      if (parent.botId === row.botId) return this.delegatesOf(parent);
    }
    const lineage = Array.isArray(row.lineage)
      ? row.lineage
      : (JSON.parse(row.lineage) as string[]);
    return [...lineage.slice(1), row.botId];
  }
  chatAudience(chatId: unknown): Set<string> {
    const row = typeof chatId === 'string' ? this.lookups.chat(chatId) : undefined;
    if (!row) return new Set<string>();
    const root = row.rootId;
    const groupId = this.lookups.groupOfChat(root);
    const audience = groupId
      ? new Set(this.lookups.groupPeople(groupId))
      : new Set([this.chatOwner(root)]);
    const delegates = this.delegatesOf(row);
    if (!delegates.length) return audience;
    const audiences = delegates.map((botId) => this.botAudience(botId));
    return new Set([...audience].filter((account) => audiences.every((bots) => bots.has(account))));
  }
  canSeeChat(account: string, chatId: unknown): boolean {
    return this.chatAudience(chatId).has(account);
  }
  everyoneIn(chatId: unknown): (test: (account: string) => unknown) => boolean {
    const audience = [...this.chatAudience(chatId)];
    return (test) => audience.length > 0 && audience.every(test);
  }

  visible(account: string): VisibleIds {
    const botOwners = new Map(
      (
        this.db.prepare('SELECT botId, account FROM bot_owners').all() as {
          botId: string;
          account: string;
        }[]
      ).map((row): [string, string] => [row.botId, row.account]),
    );
    const sharedBots = new Set(
      (
        this.db.prepare('SELECT botId FROM bot_shares WHERE account=?').all(account) as {
          botId: string;
        }[]
      ).map((row) => row.botId),
    );
    const bots = new Set(
      (this.db.prepare('SELECT id FROM bots').all() as { id: string }[])
        .map((row) => row.id)
        .filter((id) => (botOwners.get(id) ?? WORKSPACE_OWNER) === account || sharedBots.has(id)),
    );
    const chatOwners = new Map(
      (
        this.db.prepare('SELECT chatId, account FROM chat_owners').all() as {
          chatId: string;
          account: string;
        }[]
      ).map((row): [string, string] => [row.chatId, row.account]),
    );
    const backing = this.groups ? this.groups.backingChats() : new Map<string, string>();
    const memberOf = new Set<string | undefined>(
      this.groups ? this.groups.listFor(account).map((group) => group.id) : [],
    );
    const chats = new Set(
      (this.db.prepare('SELECT id, rootId, parentId, botId, lineage FROM chats').all() as ChatRow[])
        .filter(
          (row) =>
            (backing.has(row.rootId)
              ? memberOf.has(backing.get(row.rootId))
              : (chatOwners.get(row.rootId) ?? WORKSPACE_OWNER) === account) &&
            this.delegatesOf(row).every((botId) => bots.has(botId)),
        )
        .map((row) => row.id),
    );
    return { bots, chats };
  }

  canSendIn(account: string, chatId: string): boolean {
    if (this.lookups.groupOfChat(chatId)) return false;
    if (!this.canSeeChat(account, chatId)) return false;
    return this.canSeeBot(account, this.lookups.chat(chatId)?.botId);
  }

  botUsableIn(chatId: unknown, botId: string): boolean {
    const audience = this.chatAudience(chatId),
      bot = this.botAudience(botId);
    return audience.size > 0 && [...audience].every((account) => bot.has(account));
  }

  notePermitted(
    note: SourcedNote,
    scope: { chatId?: unknown; account?: unknown } | null | undefined,
  ): boolean {
    if (!scope) return true;
    const audience =
      scope.chatId !== undefined
        ? this.chatAudience(scope.chatId)
        : new Set(valid(scope.account) ? [scope.account] : []);
    if (!audience.size) return false;
    const sources = Array.isArray(note.sources) ? note.sources : [];
    if (!sources.length) {
      const owner = this.botOwner(note.botId);
      return [...audience].every((account) => account === owner);
    }
    return sources.every((source) => {
      const seen = this.chatAudience(source?.chatId);
      return [...audience].every((account) => seen.has(account));
    });
  }

  mayChangeNote(account: string, note: SourcedNote): boolean {
    const sources = Array.isArray(note?.sources) ? note.sources : [];
    if (!sources.length) return this.ownsBot(account, note?.botId);
    return sources.every((source) => this.canSeeChat(account, source?.chatId));
  }

  sameAudience(a: unknown, b: unknown): boolean {
    const x = this.chatAudience(a),
      y = this.chatAudience(b);
    return x.size > 0 && x.size === y.size && [...x].every((account) => y.has(account));
  }

  auditSettingVisible(account: string, setting: unknown): boolean {
    const [kind = '', id = ''] = String(setting).split(/:(.*)/s);
    if (kind === 'chat_model' || kind === 'chat_thinking') return this.canSeeChat(account, id);
    if (kind === 'schedule_prompt' || kind === 'schedule') {
      const has = (table: string): boolean =>
        !!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
      const schedule =
        (has('schedules')
          ? (this.db
              .prepare(
                "SELECT chatId,json_extract(spec,'$.type') AS type FROM schedules WHERE id=?",
              )
              .get(id) as { chatId: string; type: string | null } | undefined)
          : null) ??
        (has('schedule_trash')
          ? (this.db
              .prepare(
                "SELECT chatId,json_extract(json_extract(row,'$.spec'),'$.type') AS type FROM schedule_trash WHERE id=?",
              )
              .get(id) as { chatId: string; type: string | null } | undefined)
          : null);
      if (!schedule || !this.canSeeChat(account, schedule.chatId)) return false;
      if (schedule.type !== 'arrival_watch') return true;
      return (
        has('schedule_requesters') &&
        this.db.prepare('SELECT account FROM schedule_requesters WHERE scheduleId=?').get(id)
          ?.account === account
      );
    }
    if (['responsibility', 'model', 'face', 'name'].includes(kind))
      return this.canSeeBot(account, id) || this.chatsWithBot(account, id);
    if (kind === 'heartbeat') return this.ownsBot(account, id);
    return kind === 'timezone';
  }
  chatsWithBot(account: string, botId: string): boolean {
    return (
      this.db.prepare('SELECT id FROM chats WHERE botId=?').all(botId) as { id: string }[]
    ).some((row) => this.canSeeChat(account, row.id));
  }

  botSharees(botId: string): string[] {
    return this.lookups.botSharees(botId);
  }

  audit(
    actor: string,
    subject: string,
    subjectId: string | null,
    action: string,
    person: string | null = null,
    detail: unknown = null,
  ): void {
    this.db
      .prepare(
        'INSERT INTO sharing_audit(at,actor,subject,subjectId,action,person,detail) VALUES (?,?,?,?,?,?,?)',
      )
      .run(
        this.now(),
        actor,
        subject,
        subjectId,
        action,
        person,
        detail === null ? null : JSON.stringify(detail),
      );
  }
  auditFor(account: string, limit = 100): SharingAuditRow[] {
    return this.db
      .prepare(
        'SELECT id,at,actor,subject,subjectId,action,person FROM sharing_audit WHERE actor=? OR person=? ORDER BY id DESC LIMIT ?',
      )
      .all(account, account, limit) as SharingAuditRow[];
  }

  share({
    subject,
    id,
    person,
    shared,
    actor,
    actionId,
  }: {
    subject: ShareSubject;
    id: string;
    person: unknown;
    shared: boolean;
    actor: unknown;
    actionId: unknown;
  }): ShareResult {
    if (
      !Object.hasOwn(SHARE_SUBJECTS, subject) ||
      typeof shared !== 'boolean' ||
      !valid(person) ||
      !valid(actor)
    )
      throw new Error('Choose a bot, a person, and whether to share.');
    if (typeof actionId !== 'string' || !actionId || actionId.length > 160)
      throw new Error('Provide a bounded action ID.');
    const fingerprint = JSON.stringify([subject, id, person, shared, actor]);
    const prior = this.db
      .prepare('SELECT * FROM sharing_actions WHERE actionId=?')
      .get(actionId) as { fingerprint: string; result: string } | undefined;
    if (prior) {
      if (prior.fingerprint !== fingerprint)
        throw new Error('This sharing request changed on retry.');
      return JSON.parse(prior.result) as ShareResult;
    }
    const { table, column } = SHARE_SUBJECTS[subject];
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const existed = !!this.db
        .prepare(`SELECT 1 FROM ${table} WHERE ${column}=? AND account=?`)
        .get(id, person);
      const effect = shareEffect(existed, shared);
      if (effect === 'add')
        this.db.prepare(`INSERT INTO ${table} VALUES (?,?,?,?)`).run(id, person, actor, this.now());
      if (effect === 'remove')
        this.db.prepare(`DELETE FROM ${table} WHERE ${column}=? AND account=?`).run(id, person);
      const changed = effect !== 'none';
      if (changed) this.audit(actor, subject, id, shared ? 'shared' : 'unshared', person);
      const result: ShareResult = { subject, id, person, shared, changed };
      this.db
        .prepare('INSERT INTO sharing_actions VALUES (?,?,?)')
        .run(actionId, fingerprint, JSON.stringify(result));
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  isGroupChat(chatId: unknown): boolean {
    return !!this.lookups.groupOfChat(chatId);
  }
  groupOfChat(chatId: unknown): string | null {
    return this.lookups.groupOfChat(chatId) ?? null;
  }
  groupBots(account: string): Set<string> {
    if (!this.groups) return new Set<string>();
    return new Set(this.groups.listFor(account).flatMap((group) => this.groups!.bots(group.id)));
  }

  accounts(): Set<string> {
    const rows = this.db
      .prepare(
        'SELECT account FROM bot_owners UNION SELECT account FROM bot_shares UNION SELECT account FROM chat_owners',
      )
      .all();
    return new Set([WORKSPACE_OWNER, ...rows.map((row) => row.account).filter(valid)]);
  }
}
