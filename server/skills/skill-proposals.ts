import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Store } from '../store/index.ts';
import { validateContent } from './user-skills.ts';
import type { SkillContentInput, SkillScope, SkillTextFile, UserSkills } from './user-skills.ts';

export const SKILL_PROPOSAL_TRANSITIONS = Object.freeze({
  pending: Object.freeze({
    approve: 'approved',
    reject: 'rejected',
    stop: 'rejected',
    expire: 'expired',
  }),
  approved: Object.freeze({}),
  rejected: Object.freeze({}),
  expired: Object.freeze({}),
});
export type SkillProposalStatus = keyof typeof SKILL_PROPOSAL_TRANSITIONS;
type SkillProposalEvent = keyof typeof SKILL_PROPOSAL_TRANSITIONS.pending;
type SkillProposalDecision =
  | { disposition: 'applied'; status: SkillProposalStatus }
  | { disposition: 'replayed' }
  | { disposition: 'refused'; reason: 'saved' | 'dismissed' | 'lapsed' };
type ProposalRow = {
  id: string;
  chatId: string;
  botId: string;
  requestId: string;
  account: string;
  payload: string;
  status: SkillProposalStatus;
  skillId: string | null;
  created: number;
  decided: number | null;
  expiresAt: number;
};
type UpdateTarget = { skillId: string; version: number };
type ProposalPayload = {
  name: string;
  description: string;
  body: string;
  files: SkillTextFile[];
  scope: SkillScope;
  updates?: UpdateTarget;
};
type SkillBefore = Pick<SkillContentInput, 'name' | 'description' | 'body'> & {
  files: SkillTextFile[];
  version: number;
};
export type SkillProposalView = Omit<ProposalRow, 'payload' | 'requestId'> &
  Omit<ProposalPayload, 'updates'> & { updates: SkillBefore | null };
export type SkillDraft = SkillContentInput;

export function skillProposalNext(status: string, event: string): SkillProposalStatus | null {
  const row: Partial<Record<SkillProposalEvent, SkillProposalStatus>> | null = Object.hasOwn(
    SKILL_PROPOSAL_TRANSITIONS,
    status,
  )
    ? SKILL_PROPOSAL_TRANSITIONS[status as SkillProposalStatus]
    : null;
  return row && Object.hasOwn(row, event)
    ? (row[event as SkillProposalEvent] as SkillProposalStatus)
    : null;
}
function decideSkillProposal(
  status: SkillProposalStatus,
  event: 'approve' | 'reject',
): SkillProposalDecision {
  const next = skillProposalNext(status, event);
  if (next !== null) return { disposition: 'applied', status: next };
  if (status === (event === 'approve' ? 'approved' : 'rejected'))
    return { disposition: 'replayed' };
  return {
    disposition: 'refused',
    reason: status === 'approved' ? 'saved' : status === 'expired' ? 'lapsed' : 'dismissed',
  };
}
export const SKILL_PROPOSAL_DAYS = 14;
const DAY_MS = 86_400_000;
const refusal = (reason: 'saved' | 'dismissed' | 'lapsed') =>
  reason === 'saved'
    ? 'This skill was already saved. Delete it from Settings > Tools > Skills instead.'
    : reason === 'lapsed'
      ? 'This skill draft lapsed. Ask the bot to draft it again.'
      : 'This skill draft was already dismissed.';
const ACCOUNT = /^(?:owner|account:.{1,200})$/;
const PENDING_PER_CHAT = 5;

export class SkillProposals {
  declare store: Store;
  declare db: DatabaseSync;
  declare user: UserSkills;
  declare now: () => number;
  constructor(
    store: Store,
    userSkills: UserSkills,
    { now = Date.now }: { now?: () => number } = {},
  ) {
    this.store = store;
    this.db = store.db;
    this.user = userSkills;
    this.now = now;
    this.db.exec(`CREATE TABLE IF NOT EXISTS skill_proposals (
      id TEXT PRIMARY KEY, chatId TEXT NOT NULL, botId TEXT NOT NULL, requestId TEXT NOT NULL, account TEXT NOT NULL, payload TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', skillId TEXT, created INTEGER NOT NULL, decided INTEGER, expiresAt INTEGER NOT NULL DEFAULT 0, UNIQUE(chatId,requestId))`);
    const columns = new Set(
      (this.db.prepare('PRAGMA table_info(skill_proposals)').all() as { name: string }[]).map(
        (c) => c.name,
      ),
    );
    if (!columns.has('expiresAt'))
      this.db.exec('ALTER TABLE skill_proposals ADD COLUMN expiresAt INTEGER NOT NULL DEFAULT 0');
    this.db
      .prepare('UPDATE skill_proposals SET expiresAt=created+? WHERE expiresAt=0')
      .run(SKILL_PROPOSAL_DAYS * DAY_MS);
  }
  before(target: UpdateTarget | undefined): SkillBefore | null {
    const v = target ? this.user.version(target.skillId, target.version) : undefined;
    return v
      ? {
          name: v.name,
          description: v.description,
          body: v.body,
          files: JSON.parse(v.files) as SkillTextFile[],
          version: v.n,
        }
      : null;
  }
  view(row: ProposalRow): SkillProposalView {
    const { name, description, body, files, scope, updates } = JSON.parse(
      row.payload,
    ) as ProposalPayload;
    return {
      id: row.id,
      chatId: row.chatId,
      botId: row.botId,
      account: row.account,
      status: row.status,
      name,
      description,
      body,
      files,
      scope,
      updates: this.before(updates),
      skillId: row.skillId,
      created: row.created,
      decided: row.decided,
      expiresAt: row.expiresAt,
    };
  }
  list(chatId: string | null | undefined, account: string): SkillProposalView[] {
    if (!chatId) return [];
    this.store.chat(chatId);
    return (
      this.db
        .prepare(
          "SELECT * FROM skill_proposals WHERE chatId=? AND account=? ORDER BY (status='pending') DESC,created DESC,rowid DESC LIMIT 50",
        )
        .all(chatId, account) as ProposalRow[]
    ).map((row) => this.view(row));
  }
  all(chatId: string): SkillProposalView[] {
    this.store.chat(chatId);
    return (
      this.db
        .prepare(
          "SELECT * FROM skill_proposals WHERE chatId=? ORDER BY (status='pending') DESC,created DESC,rowid DESC LIMIT 50",
        )
        .all(chatId) as ProposalRow[]
    ).map((row) => this.view(row));
  }
  pending() {
    return this.db
      .prepare(
        "SELECT id,chatId,account,created AS at FROM skill_proposals WHERE status='pending' AND expiresAt>?",
      )
      .all(this.now()) as { id: string; chatId: string; account: string; at: number }[];
  }
  hiddenFrom(item: { target?: unknown } | null | undefined, account: string): boolean {
    if (typeof item?.target !== 'string' || !item.target.startsWith('skill-')) return false;
    return (
      (
        this.db
          .prepare('SELECT account FROM skill_proposals WHERE id=?')
          .get(item.target.slice(6)) as { account: string } | undefined
      )?.account !== account
    );
  }
  propose({
    chat,
    bot,
    account,
    requestId,
    draft,
    bots,
  }: {
    chat: { id: string };
    bot: { id: string };
    account: unknown;
    requestId: unknown;
    draft: SkillDraft;
    bots?: unknown;
  }): SkillProposalView {
    if (typeof account !== 'string' || !ACCOUNT.test(account))
      throw new Error('Signed-in account is missing.');
    if (typeof requestId !== 'string' || !requestId || requestId.length > 200)
      throw new Error('Provide a bounded request identity.');
    const content = validateContent({
      name: draft.name,
      description: draft.description,
      body: draft.body,
      files: draft.files,
    });
    const scope =
      bots === 'all' ? { all: true, bots: {} } : { all: false, bots: { [bot.id]: true } };
    const target = this.user.updateTarget(account, content.name);
    const base = this.before(target ? { skillId: target.id, version: target.version } : undefined);
    if (
      base &&
      JSON.stringify([base.name, base.description, base.body, base.files]) ===
        JSON.stringify([content.name, content.description, content.body, content.files])
    )
      throw new Error('That skill already says this. Nothing was drafted.');
    const drafted: ProposalPayload = {
      name: content.name,
      description: content.description,
      body: content.body,
      files: content.files,
      scope,
    };
    if (target) drafted.updates = { skillId: target.id, version: target.version };
    const payload = JSON.stringify(drafted);
    const existing = this.db
      .prepare('SELECT * FROM skill_proposals WHERE chatId=? AND requestId=?')
      .get(chat.id, requestId) as ProposalRow | undefined;
    if (existing) {
      if (existing.payload !== payload) throw new Error('A replayed skill proposal has changed.');
      return this.view(existing);
    }
    if (
      (
        this.db
          .prepare(
            "SELECT COUNT(*) AS n FROM skill_proposals WHERE chatId=? AND status='pending' AND expiresAt>?",
          )
          .get(chat.id, this.now()) as { n: number }
      ).n >= PENDING_PER_CHAT
    )
      throw new Error('Approve or dismiss the pending skill drafts in this conversation first.');
    const id = randomUUID();
    const at = this.now();
    this.db
      .prepare(
        'INSERT INTO skill_proposals(id,chatId,botId,requestId,account,payload,created,expiresAt) VALUES (?,?,?,?,?,?,?,?)',
      )
      .run(id, chat.id, bot.id, requestId, account, payload, at, at + SKILL_PROPOSAL_DAYS * DAY_MS);
    this.store.log(
      chat.id,
      'question',
      'A skill draft is waiting for your approval in this conversation.',
    );
    return this.view(
      this.db.prepare('SELECT * FROM skill_proposals WHERE id=?').get(id) as ProposalRow,
    );
  }
  row(id: unknown, chatId: unknown, account: string): ProposalRow {
    const row =
      typeof id === 'string' && typeof chatId === 'string'
        ? (this.db
            .prepare('SELECT * FROM skill_proposals WHERE id=? AND chatId=?')
            .get(id, chatId) as ProposalRow | undefined)
        : null;
    if (!row || row.account !== account)
      throw new Error('Skill draft not found in this conversation.');
    return row;
  }
  approve(
    { id, chatId, edit }: { id: unknown; chatId: string; edit?: unknown },
    account: string,
  ): SkillProposalView {
    const row = this.row(id, chatId, account);
    const decision = decideSkillProposal(row.status, 'approve');
    if (decision.disposition === 'replayed') return this.view(row);
    if (decision.disposition === 'refused') throw new Error(refusal(decision.reason));
    if (row.expiresAt <= this.now()) throw new Error(refusal('lapsed'));
    const fields = ['name', 'description', 'body', 'files', 'scope'];
    if (
      edit !== undefined &&
      (!edit ||
        typeof edit !== 'object' ||
        Array.isArray(edit) ||
        ![Object.prototype, null].includes(Object.getPrototypeOf(edit)) ||
        Object.keys(edit).some((k) => !fields.includes(k)))
    )
      throw new Error('Unsupported skill draft fields.');
    const saved = JSON.parse(row.payload) as ProposalPayload;
    const draft =
      edit === undefined
        ? saved
        : {
            ...saved,
            ...Object.fromEntries(
              fields
                .filter((k) => (edit as Record<string, unknown>)[k] !== undefined)
                .map((k) => [k, (edit as Record<string, unknown>)[k]]),
            ),
          };
    const skill = this.save(account, row.id, draft);
    this.db
      .prepare(
        "UPDATE skill_proposals SET status=?,skillId=?,decided=? WHERE id=? AND status='pending'",
      )
      .run(decision.status, skill.id, this.now(), row.id);
    this.store.log(chatId, 'question', 'A skill draft was approved.');
    return this.view(
      this.db.prepare('SELECT * FROM skill_proposals WHERE id=?').get(row.id) as ProposalRow,
    );
  }
  reject({ id, chatId }: { id: unknown; chatId: unknown }, account: string): SkillProposalView {
    const row = this.row(id, chatId, account);
    const decision = decideSkillProposal(row.status, 'reject');
    if (decision.disposition === 'replayed') return this.view(row);
    if (decision.disposition === 'refused') throw new Error(refusal(decision.reason));
    this.db
      .prepare("UPDATE skill_proposals SET status=?,decided=? WHERE id=? AND status='pending'")
      .run(decision.status, this.now(), row.id);
    return this.view(
      this.db.prepare('SELECT * FROM skill_proposals WHERE id=?').get(row.id) as ProposalRow,
    );
  }
  cancelChat(chatId: string): void {
    this.db
      .prepare("UPDATE skill_proposals SET status=?,decided=? WHERE chatId=? AND status='pending'")
      .run(skillProposalNext('pending', 'stop'), this.now(), chatId);
  }
  expire() {
    const at = this.now();
    const result = this.db
      .prepare(
        "UPDATE skill_proposals SET status=?,decided=? WHERE status='pending' AND expiresAt<=?",
      )
      .run(skillProposalNext('pending', 'expire'), at, at);
    return { expired: Number(result.changes) };
  }
  private save(account: string, proposalId: string, draft: ProposalPayload) {
    const actionId = `skillprop-${proposalId}`;
    if (!draft.updates)
      return this.user.create(account, {
        actionId,
        name: draft.name,
        description: draft.description,
        body: draft.body,
        files: draft.files,
        scope: draft.scope,
        source: 'created',
      });
    const current = this.user.get(account, draft.updates.skillId);
    if (current.version !== draft.updates.version)
      throw new Error(
        'This skill changed after the draft was made. Ask the bot to draft it again.',
      );
    return this.user.update(account, {
      id: current.id,
      expectedRevision: current.revision,
      actionId,
      name: draft.name,
      description: draft.description,
      body: draft.body,
      files: draft.files,
    });
  }
}
