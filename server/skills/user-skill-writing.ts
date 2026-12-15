import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { SkillBundles } from './skill-bundles.ts';
import { USER_SKILL_LIMITS, fail, plain, slugify, validateContent } from './skill-content.ts';
import type { SkillContent } from './skill-content.ts';
import { validateMetadata } from './skill-md.ts';

export type UserSkillState = 'active' | 'disabled' | 'archived';
export type UserSkillCommand = 'enable' | 'disable' | 'archive' | 'restore';
export type UserSkillRow = {
  id: string;
  account: string;
  slug: string;
  state: UserSkillState;
  archivedFrom: string | null;
  revision: number;
  version: number;
  scope: string;
  created: number;
  updated: number;
};
export type UserSkillVersionRow = {
  skillId: string;
  n: number;
  name: string;
  description: string;
  body: string;
  files: string;
  sha256: string;
  bytes: number;
  source: string;
  created: number;
};
export type SkillScope = { all: boolean; bots: Record<string, boolean> };
export type OwnSkillEntry = {
  id: string;
  skillId: string;
  name: string;
  description: string;
  version: string;
  enabled: boolean;
  owner: 'yours';
};
export type PreferencePolicy = {
  decide(request: { action: string; resource: string }, lineage: string[]): { decision: string };
};
export type UserSkillCreateInput = {
  actionId: string;
  name?: unknown;
  description?: unknown;
  body?: unknown;
  files?: unknown;
  source?: string;
  scope?: unknown;
  importId?: string;
  metadata?: unknown;
};
export type UserSkillUpdateInput = {
  id: unknown;
  expectedRevision: number;
  actionId: string;
  name?: unknown;
  description?: unknown;
  body?: unknown;
  files?: unknown;
  restoreVersion?: number;
  importId?: string;
};
export type UserSkillStateInput = {
  id: unknown;
  expectedRevision: number;
  actionId: string;
  action: UserSkillCommand;
};
export type UserSkillScopeInput = {
  id: unknown;
  expectedRevision: number;
  actionId: string;
  all?: boolean;
  bots?: Record<string, unknown>;
};

export const restoredSkillState = (row: Pick<UserSkillRow, 'archivedFrom'>): UserSkillState =>
  row.archivedFrom === 'disabled' ? 'disabled' : 'active';
export const skillVersionHash = (text: string) => createHash('sha256').update(text).digest('hex');

type UserSkillWriter<View> = {
  db: DatabaseSync;
  bundles: SkillBundles;
  account(value: unknown): string;
  policyCheck(): void;
  replay(account: string, actionId: unknown, action: string, skillId?: unknown): string | null;
  get(account: string, id: unknown): View;
  botIds(account: string): Set<string>;
  tx<Result>(fn: () => Result): Result;
  row(account: string, id: unknown): UserSkillRow;
  fenced(row: UserSkillRow, expected: number): void;
  version(skillId: string, n: number): UserSkillVersionRow | undefined;
  writeVersion(
    skillId: string,
    n: number,
    content: SkillContent,
    source: string,
    now: number,
  ): void;
  audit(
    account: string,
    skillId: string,
    action: string,
    revision: number,
    actionId: string,
    detail: Record<string, unknown>,
    now: number,
  ): void;
};

const normalizeScope = (bots: Set<string>, value: unknown): SkillScope => {
  plain(value, ['all', 'bots'], 'scope');
  if (typeof value.all !== 'boolean') fail('Choose whether the skill is on for every bot.');
  const out: Record<string, boolean> = Object.create(null);
  if (value.bots !== undefined) {
    plain(value.bots, Object.keys(value.bots ?? {}), 'bot scope');
    const entries = Object.entries(value.bots);
    if (entries.length > 200) fail('Too many bot choices.');
    for (const [id, on] of entries) {
      if (!bots.has(id) || typeof on !== 'boolean') fail('Choose existing bots with on or off.');
      out[id] = on;
    }
  }
  return { all: value.all, bots: out };
};

export function createUserSkill<View>(
  skills: UserSkillWriter<View>,
  account: string,
  input: UserSkillCreateInput,
  now: number,
): View {
  skills.account(account);
  skills.policyCheck();
  plain(
    input,
    ['actionId', 'name', 'description', 'body', 'files', 'source', 'scope', 'importId', 'metadata'],
    'skill',
  );
  const replayed = skills.replay(account, input.actionId, 'create');
  if (replayed) return skills.get(account, replayed);
  if (!['created', 'imported'].includes(input.source ?? 'created')) fail('Unknown skill source.');
  if (input.importId !== undefined && (input.files !== undefined || input.metadata !== undefined))
    fail('An imported zip or folder brings its own files and metadata.');
  const imported =
    input.importId === undefined ? null : skills.bundles.staged(account, input.importId, now);
  const metadata = imported ? imported.metadata : validateMetadata(input.metadata);
  const content = validateContent({
    name: input.name,
    description: input.description,
    body: input.body,
    files: input.files,
  });
  const scope: SkillScope =
    input.scope === undefined
      ? { all: true, bots: Object.create(null) }
      : normalizeScope(skills.botIds(account), input.scope);
  const slug = slugify(content.name);
  return skills.tx(() => {
    if (
      (
        skills.db.prepare('SELECT COUNT(*) AS n FROM user_skills WHERE account=?').get(account) as {
          n: number;
        }
      ).n >= USER_SKILL_LIMITS.skills
    )
      fail(`You can keep at most ${USER_SKILL_LIMITS.skills} skills, archived ones included.`);
    const clash = skills.db
      .prepare('SELECT state FROM user_skills WHERE account=? AND slug=?')
      .get(account, slug) as { state: UserSkillState } | undefined;
    if (clash)
      fail(
        clash.state === 'archived'
          ? 'A deleted skill uses this name. Restore it from Deleted skills, or update it from this import.'
          : `You already have a skill called "${slug}". Edit it, update it from this import, or pick another name.`,
      );
    const id = randomUUID();
    skills.db
      .prepare(
        'INSERT INTO user_skills(id,account,slug,state,archivedFrom,revision,version,scope,created,updated) VALUES (?,?,?,?,?,?,?,?,?,?)',
      )
      .run(id, account, slug, 'active', null, 1, 1, JSON.stringify(scope), now, now);
    skills.writeVersion(id, 1, content, input.source ?? 'created', now);
    skills.bundles.attach(id, 1, imported?.files ?? [], metadata);
    if (imported) skills.bundles.consume(input.importId!);
    skills.audit(
      account,
      id,
      'create',
      1,
      input.actionId,
      {
        version: 1,
        source: input.source ?? 'created',
        ...(imported ? { files: imported.files.length } : {}),
      },
      now,
    );
    return skills.get(account, id);
  });
}

export function updateUserSkill<View>(
  skills: UserSkillWriter<View>,
  account: string,
  input: UserSkillUpdateInput,
  now: number,
): View {
  skills.account(account);
  skills.policyCheck();
  plain(
    input,
    [
      'id',
      'expectedRevision',
      'actionId',
      'name',
      'description',
      'body',
      'files',
      'restoreVersion',
      'importId',
    ],
    'skill',
  );
  const importing = input.importId !== undefined;
  if (importing && [input.files, input.restoreVersion].some((v) => v !== undefined))
    fail('An imported zip or folder brings its own files.');
  const replayed = skills.replay(
    account,
    input.actionId,
    importing ? 'import-update' : input.restoreVersion === undefined ? 'edit' : 'restore-version',
    input.id,
  );
  if (replayed) return skills.get(account, replayed);
  return skills.tx(() => {
    const row = skills.row(account, input.id);
    skills.fenced(row, input.expectedRevision);
    if (row.state === 'archived' && !importing) fail('Restore this skill before editing it.');
    const current = skills.version(row.id, row.version) as UserSkillVersionRow;
    const imported = importing ? skills.bundles.staged(account, input.importId, now) : null;
    let next: SkillContent;
    if (imported) {
      next = validateContent({
        name: input.name ?? imported.name,
        description: input.description ?? imported.description,
        body: input.body ?? imported.body,
      });
    } else if (input.restoreVersion !== undefined) {
      if ([input.name, input.description, input.body, input.files].some((v) => v !== undefined))
        fail('Restore a version or edit, not both.');
      const old = Number.isSafeInteger(input.restoreVersion)
        ? skills.version(row.id, input.restoreVersion)
        : null;
      if (!old) fail('Skill version not found.');
      next = validateContent({
        name: old.name,
        description: old.description,
        body: old.body,
        files: JSON.parse(old.files),
      });
    } else {
      next = validateContent({
        name: input.name ?? current.name,
        description: input.description ?? current.description,
        body: input.body ?? current.body,
        files: input.files ?? JSON.parse(current.files),
      });
    }
    if (slugify(next.name) !== row.slug)
      fail(
        `The id "${row.slug}" is fixed. Keep a name that still reads as ${row.slug}, or create a new skill.`,
      );
    if (
      !imported &&
      skillVersionHash(JSON.stringify([next.name, next.description, next.body, next.files])) ===
        current.sha256
    )
      fail('Nothing changed.');
    if (row.version >= USER_SKILL_LIMITS.versions)
      fail('Version capacity reached; older versions are kept. Create a new skill instead.');
    const version = row.version + 1,
      revision = row.revision + 1;
    const restored = row.state === 'archived';
    if (imported) {
      skills.writeVersion(row.id, version, next, 'imported', now);
      skills.bundles.attach(row.id, version, imported.files, imported.metadata);
      skills.bundles.consume(input.importId as string);
    } else {
      const bundled = new Set(
        skills.bundles
          .files(row.id, input.restoreVersion ?? row.version)
          .map((f) => f.path.toLowerCase()),
      );
      const clash = next.files.find((f) => bundled.has(f.path.toLowerCase()));
      if (clash) fail(`${clash.path} is already one of the skill’s imported files.`);
      skills.writeVersion(
        row.id,
        version,
        next,
        input.restoreVersion === undefined ? 'edited' : 'restored',
        now,
      );
      skills.bundles.carry(row.id, input.restoreVersion ?? row.version, version);
    }
    const state = restored ? restoredSkillState(row) : row.state;
    skills.db
      .prepare(
        'UPDATE user_skills SET version=?,revision=?,state=?,archivedFrom=?,updated=? WHERE id=?',
      )
      .run(version, revision, state, restored ? null : row.archivedFrom, now, row.id);
    skills.audit(
      account,
      row.id,
      imported ? 'import-update' : input.restoreVersion === undefined ? 'edit' : 'restore-version',
      revision,
      input.actionId,
      {
        version,
        from: input.restoreVersion ?? row.version,
        ...(imported ? { files: imported.files.length } : {}),
        ...(restored ? { restored: true } : {}),
      },
      now,
    );
    return skills.get(account, row.id);
  });
}
