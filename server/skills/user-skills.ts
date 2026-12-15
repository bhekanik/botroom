import { sensitive } from '../trust/index.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { Store } from '../store/index.ts';
import { isScript, readSkillZip } from './skill-import.ts';
import type { SkillFileKind } from './skill-import.ts';
import { BUNDLE_LIMITS, SkillBundles } from './skill-bundles.ts';
import { USER_SKILL_LIMITS, bytes, fail, plain, slugify } from './skill-content.ts';
import type { SkillContent, SkillTextFile } from './skill-content.ts';
import { parseSkillMd } from './skill-md.ts';
import {
  createUserSkill,
  updateUserSkill,
  restoredSkillState,
  skillVersionHash as hash,
} from './user-skill-writing.ts';
import type {
  UserSkillState,
  UserSkillCommand,
  UserSkillRow,
  UserSkillVersionRow,
  SkillScope,
  OwnSkillEntry,
  PreferencePolicy,
  UserSkillCreateInput,
  UserSkillUpdateInput,
  UserSkillStateInput,
  UserSkillScopeInput,
} from './user-skill-writing.ts';

export { restoredSkillState } from './user-skill-writing.ts';
export type {
  UserSkillState,
  UserSkillCommand,
  SkillScope,
  OwnSkillEntry,
  PreferencePolicy,
  UserSkillCreateInput,
  UserSkillUpdateInput,
  UserSkillStateInput,
  UserSkillScopeInput,
} from './user-skill-writing.ts';

export { USER_SKILL_LIMITS, slugify, validateContent } from './skill-content.ts';
export type { SkillContent, SkillContentInput, SkillTextFile } from './skill-content.ts';
export { parseImport, parseSkillMd } from './skill-md.ts';

type UserSkillTransition = Readonly<{
  from: readonly UserSkillState[];
  to: (row: Pick<UserSkillRow, 'archivedFrom'>) => UserSkillState;
  rememberFrom: boolean;
}>;
export const userSkillTransitions: Readonly<Record<UserSkillCommand, UserSkillTransition>> =
  Object.freeze({
    enable: Object.freeze({
      from: Object.freeze<UserSkillState[]>(['disabled']),
      to: () => 'active',
      rememberFrom: false,
    }),
    disable: Object.freeze({
      from: Object.freeze<UserSkillState[]>(['active']),
      to: () => 'disabled',
      rememberFrom: false,
    }),
    archive: Object.freeze({
      from: Object.freeze<UserSkillState[]>(['active', 'disabled']),
      to: () => 'archived',
      rememberFrom: true,
    }),
    restore: Object.freeze({
      from: Object.freeze<UserSkillState[]>(['archived']),
      to: restoredSkillState,
      rememberFrom: false,
    }),
  });
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ACTION_ID = /^[A-Za-z0-9_-]{8,80}$/;
const ACCOUNT = /^(?:owner|account:.{1,200})$/;

export { isScript };

export class UserSkills {
  declare store: Store;
  declare db: DatabaseSync;
  declare bundles: SkillBundles;
  declare canSeeBot?: (account: string, botId: string) => boolean;
  declare policy?: PreferencePolicy;
  constructor(store: Store) {
    this.store = store;
    this.db = store.db;
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS user_skills(id TEXT PRIMARY KEY,account TEXT NOT NULL,slug TEXT NOT NULL,state TEXT NOT NULL,archivedFrom TEXT,revision INTEGER NOT NULL,version INTEGER NOT NULL,scope TEXT NOT NULL,created INTEGER NOT NULL,updated INTEGER NOT NULL,UNIQUE(account,slug));
      CREATE TABLE IF NOT EXISTS user_skill_versions(skillId TEXT NOT NULL,n INTEGER NOT NULL,name TEXT NOT NULL,description TEXT NOT NULL,body TEXT NOT NULL,files TEXT NOT NULL,sha256 TEXT NOT NULL,bytes INTEGER NOT NULL,source TEXT NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(skillId,n));
      CREATE TABLE IF NOT EXISTS user_skill_audit(id INTEGER PRIMARY KEY AUTOINCREMENT,account TEXT NOT NULL,skillId TEXT NOT NULL,action TEXT NOT NULL,revision INTEGER NOT NULL,actionId TEXT NOT NULL,detail TEXT NOT NULL,created INTEGER NOT NULL,UNIQUE(account,actionId));`);
    this.bundles = new SkillBundles(store);
  }

  account(value: unknown): string {
    if (typeof value !== 'string' || !ACCOUNT.test(value)) fail('Signed-in account is missing.');
    return value;
  }
  botIds(account: string): Set<string> {
    return new Set(
      this.store
        .bots()
        .filter((bot) => (this.canSeeBot ? this.canSeeBot(account, bot.id) : true))
        .map((bot) => bot.id),
    );
  }
  row(account: string, id: unknown): UserSkillRow {
    const row =
      typeof id === 'string'
        ? (this.db
            .prepare('SELECT * FROM user_skills WHERE id=? AND account=?')
            .get(id, account) as UserSkillRow | undefined)
        : null;
    if (!row) fail('Skill not found.');
    return row;
  }
  version(skillId: string, n: number): UserSkillVersionRow | undefined {
    return this.db
      .prepare('SELECT * FROM user_skill_versions WHERE skillId=? AND n=?')
      .get(skillId, n) as UserSkillVersionRow | undefined;
  }
  summary(row: UserSkillRow) {
    const v = this.version(row.id, row.version) as UserSkillVersionRow,
      scope = JSON.parse(row.scope) as SkillScope,
      files = JSON.parse(v.files) as SkillTextFile[];
    const bundle = this.db
      .prepare(
        'SELECT kind,COUNT(*) AS n,SUM(bytes) AS bytes FROM user_skill_bundle_files WHERE skillId=? AND n=? GROUP BY kind',
      )
      .all(row.id, row.version) as { kind: SkillFileKind; n: number; bytes: number }[];
    return {
      id: row.id,
      bundle: {
        files: bundle.reduce((sum, k) => sum + k.n, 0),
        bytes: bundle.reduce((sum, k) => sum + k.bytes, 0),
        kinds: Object.fromEntries(bundle.map((k) => [k.kind, k.n])),
      },
      slug: row.slug,
      modelId: `user:${row.slug}`,
      name: v.name,
      description: v.description,
      state: row.state,
      revision: row.revision,
      version: row.version,
      scope: { all: scope.all, bots: scope.bots },
      updated: row.updated,
      created: row.created,
      bytes: v.bytes,
      files: files.map((f) => ({ path: f.path, bytes: bytes(f.text), inert: isScript(f.path) })),
    };
  }
  list(account: string) {
    this.account(account);
    return {
      limits: USER_SKILL_LIMITS,
      skills: (
        this.db
          .prepare('SELECT * FROM user_skills WHERE account=? ORDER BY updated DESC,rowid DESC')
          .all(account) as UserSkillRow[]
      ).map((row) => this.summary(row)),
    };
  }
  get(account: string, id: unknown) {
    this.account(account);
    const row = this.row(account, id),
      v = this.version(row.id, row.version) as UserSkillVersionRow;
    return {
      ...this.summary(row),
      body: v.body,
      sha256: v.sha256,
      source: v.source,
      fileText: JSON.parse(v.files) as SkillTextFile[],
      bundleFiles: this.bundles
        .files(row.id, row.version)
        .map(({ path, kind, bytes: size }) => ({ path, kind, bytes: size })),
      metadata: this.bundles.metadata(row.id, row.version),
      versions: this.db
        .prepare(
          'SELECT n,name,source,sha256,bytes,created FROM user_skill_versions WHERE skillId=? ORDER BY n DESC LIMIT 100',
        )
        .all(row.id) as Pick<
        UserSkillVersionRow,
        'n' | 'name' | 'source' | 'sha256' | 'bytes' | 'created'
      >[],
      audit: (
        this.db
          .prepare(
            'SELECT id,action,revision,detail,created FROM user_skill_audit WHERE skillId=? AND account=? ORDER BY id DESC LIMIT 60',
          )
          .all(row.id, account) as {
          id: number;
          action: string;
          revision: number;
          detail: string;
          created: number;
        }[]
      ).map((a) => ({ ...a, detail: JSON.parse(a.detail) as Record<string, unknown> })),
    };
  }
  read(account: string, id: unknown, n: number) {
    const row = this.row(this.account(account), id),
      v = this.version(row.id, n);
    if (!v) fail('Skill version not found.');
    return { ...v, files: JSON.parse(v.files) as SkillTextFile[] };
  }

  tx<Result>(fn: () => Result): Result {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  replay(account: string, actionId: unknown, action: string, skillId?: unknown): string | null {
    if (typeof actionId !== 'string' || !ACTION_ID.test(actionId))
      fail('Provide a request identity of 8–80 letters, numbers, - or _.');
    const old = this.db
      .prepare('SELECT skillId,action FROM user_skill_audit WHERE account=? AND actionId=?')
      .get(account, actionId) as { skillId: string; action: string } | undefined;
    if (!old) return null;
    if (old.action !== action || (skillId !== undefined && old.skillId !== skillId))
      fail('That request identity was already used for a different change.');
    return old.skillId;
  }
  audit(
    account: string,
    skillId: string,
    action: string,
    revision: number,
    actionId: string,
    detail: Record<string, unknown>,
    now: number,
  ): void {
    this.db
      .prepare(
        'INSERT INTO user_skill_audit(account,skillId,action,revision,actionId,detail,created) VALUES (?,?,?,?,?,?,?)',
      )
      .run(account, skillId, action, revision, actionId, JSON.stringify(detail), now);
  }
  policyCheck(): void {
    if (
      this.policy?.decide({ action: 'preference', resource: 'user_skills' }, ['owner']).decision ===
      'deny'
    )
      fail('Skill changes are denied by policy.');
  }
  fenced(row: UserSkillRow, expected: number): void {
    if (!Number.isSafeInteger(expected) || expected < 1)
      fail('Provide the exact skill revision you are editing.');
    if (row.revision !== expected)
      throw Object.assign(new Error('This skill changed; reload before saving.'), { status: 409 });
  }

  async stageImport(account: string, buffer: unknown, now = Date.now()) {
    this.account(account);
    this.policyCheck();
    const read = await readSkillZip(buffer),
      parsed = parseSkillMd(read.skillMd);
    const warnings = [...parsed.warnings],
      count = (kind: SkillFileKind) => read.files.filter((f) => f.kind === kind).length;
    if (sensitive(read.skillMd))
      fail('SKILL.md contains recognizable credentials. Remove them before importing.');
    if (count('script'))
      warnings.push('Scripts are stored with the skill. Botroom never runs them.');
    if (count('asset'))
      warnings.push(
        'Images, PDFs and other binary files are stored for reference. Bots never read them.',
      );
    return this.bundles.stage(
      account,
      {
        name: parsed.name,
        description: parsed.description,
        body: parsed.body,
        metadata: parsed.metadata,
        warnings,
      },
      read,
      now,
    );
  }

  create(account: string, input: UserSkillCreateInput, now = Date.now()) {
    return createUserSkill(this, account, input, now);
  }
  writeVersion(
    skillId: string,
    n: number,
    content: SkillContent,
    source: string,
    now: number,
  ): void {
    this.db
      .prepare('INSERT INTO user_skill_versions VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(
        skillId,
        n,
        content.name,
        content.description,
        content.body,
        JSON.stringify(content.files),
        hash(JSON.stringify([content.name, content.description, content.body, content.files])),
        content.bytes,
        source,
        now,
      );
  }
  update(account: string, input: UserSkillUpdateInput, now = Date.now()) {
    return updateUserSkill(this, account, input, now);
  }
  setState(account: string, input: UserSkillStateInput, now = Date.now()) {
    this.account(account);
    this.policyCheck();
    plain(input, ['id', 'expectedRevision', 'actionId', 'action'], 'skill');
    if (!['enable', 'disable', 'archive', 'restore'].includes(input.action))
      fail('Choose enable, disable, archive or restore.');
    const replayed = this.replay(account, input.actionId, input.action, input.id);
    if (replayed) return this.get(account, replayed);
    return this.tx(() => {
      const row = this.row(account, input.id);
      this.fenced(row, input.expectedRevision);
      const rule = userSkillTransitions[input.action],
        to = rule.to(row);
      if (!rule.from.includes(row.state)) fail(`A ${row.state} skill cannot be ${input.action}d.`);
      const revision = row.revision + 1;
      this.db
        .prepare('UPDATE user_skills SET state=?,archivedFrom=?,revision=?,updated=? WHERE id=?')
        .run(to, rule.rememberFrom ? row.state : null, revision, now, row.id);
      this.audit(
        account,
        row.id,
        input.action,
        revision,
        input.actionId,
        { from: row.state, to },
        now,
      );
      return this.get(account, row.id);
    });
  }
  setScope(account: string, input: UserSkillScopeInput, now = Date.now()) {
    this.account(account);
    this.policyCheck();
    plain(input, ['id', 'expectedRevision', 'actionId', 'all', 'bots'], 'skill');
    if (input.all === undefined && input.bots === undefined) fail('Choose what to change.');
    if (input.all !== undefined && typeof input.all !== 'boolean')
      fail('Choose on or off for every bot.');
    const replayed = this.replay(account, input.actionId, 'scope', input.id);
    if (replayed) return this.get(account, replayed);
    const known = this.botIds(account);
    return this.tx(() => {
      const row = this.row(account, input.id);
      this.fenced(row, input.expectedRevision);
      const scope = JSON.parse(row.scope) as SkillScope,
        bots: Record<string, boolean> = Object.create(null);
      Object.assign(bots, scope.bots);
      if (input.bots !== undefined) {
        plain(input.bots, Object.keys(input.bots ?? {}), 'bot scope');
        for (const [botId, on] of Object.entries(input.bots)) {
          if (!known.has(botId) || (on !== null && typeof on !== 'boolean'))
            fail('Choose existing bots with on, off or null.');
          if (on === null) delete bots[botId];
          else bots[botId] = on;
        }
      }
      const next = { all: input.all ?? scope.all, bots };
      const revision = row.revision + 1;
      this.db
        .prepare('UPDATE user_skills SET scope=?,revision=?,updated=? WHERE id=?')
        .run(JSON.stringify(next), revision, now, row.id);
      this.audit(
        account,
        row.id,
        'scope',
        revision,
        input.actionId,
        { before: scope, after: next },
        now,
      );
      return this.get(account, row.id);
    });
  }

  updateTarget(account: string, name: string): { id: string; version: number } | undefined {
    return this.db
      .prepare(
        "SELECT id,version FROM user_skills WHERE account=? AND slug=? AND state!='archived'",
      )
      .get(account, slugify(name)) as { id: string; version: number } | undefined;
  }

  appliesTo(scope: SkillScope, botId: string): boolean | undefined {
    return Object.hasOwn(scope.bots, botId) ? scope.bots[botId] : scope.all;
  }
  eligible(account: string, botId: string): OwnSkillEntry[] {
    return (
      this.db
        .prepare(
          "SELECT s.id,s.slug,s.scope,s.version,v.name,v.description FROM user_skills s JOIN user_skill_versions v ON v.skillId=s.id AND v.n=s.version WHERE s.account=? AND s.state='active' ORDER BY s.updated DESC,s.rowid DESC",
        )
        .all(account) as {
        id: string;
        slug: string;
        scope: string;
        version: number;
        name: string;
        description: string;
      }[]
    )
      .filter((row) => this.appliesTo(JSON.parse(row.scope) as SkillScope, botId))
      .map((row) => ({
        id: `user:${row.slug}`,
        skillId: row.id,
        name: row.name,
        description: row.description,
        version: String(row.version),
        enabled: true,
        owner: 'yours',
      }));
  }
  payload(skillId: string, version: string | number) {
    const v = this.version(skillId, Number(version));
    if (!v) fail('Skill version not found.');
    const files = [
      ...(JSON.parse(v.files) as SkillTextFile[]).map((f) => ({
        path: f.path,
        kind: isScript(f.path) ? 'script' : 'reference',
        bytes: bytes(f.text),
      })),
      ...this.bundles
        .files(skillId, v.n)
        .map(({ path, kind, bytes: size }) => ({ path, kind, bytes: size })),
    ];
    const listed = files.slice(0, BUNDLE_LIMITS.listed),
      kinds: Record<string, number> = {};
    for (const f of files) kinds[f.kind] = (kinds[f.kind] ?? 0) + 1;
    return {
      name: v.name,
      description: v.description,
      version: String(v.n),
      body: v.body,
      sha256: v.sha256,
      origin: 'user',
      yours: true,
      metadata: this.bundles.metadata(skillId, v.n),
      files: listed.map((f) => ({ ...f, inert: f.kind === 'script' || f.kind === 'asset' })),
      fileCounts: kinds,
      ...(files.length > listed.length ? { filesNotListed: files.length - listed.length } : {}),
    };
  }
  async readFile(skillId: string, version: string | number, path: string, offset = 0) {
    if (typeof path !== 'string' || !path || path.length > 240)
      fail('Name one of the skill’s files by its path.');
    if (!Number.isSafeInteger(offset) || offset < 0)
      fail('offset must be a whole number of characters, 0 or more.');
    const n = Number(version),
      inline = (JSON.parse(this.version(skillId, n)?.files ?? '[]') as SkillTextFile[]).find(
        (entry) => entry.path === path,
      );
    let text: string, kind: string;
    if (inline) {
      text = inline.text;
      kind = isScript(path) ? 'script' : 'reference';
    } else {
      const row = this.bundles.file(skillId, n, path);
      if (!row) fail('No such file in this skill.');
      if (row.text !== 1) fail(`${path} is a binary file (${row.kind}). Bots can’t read it.`);
      kind = row.kind;
      text = new TextDecoder().decode(await this.bundles.bytes(row.sha256)).replace(/\r\n?/g, '\n');
    }
    const chunk = text.slice(offset, offset + BUNDLE_LIMITS.read),
      end = offset + chunk.length;
    return {
      path,
      kind,
      characters: text.length,
      offset,
      text: chunk,
      ...(end < text.length ? { nextOffset: end } : {}),
    };
  }
}
