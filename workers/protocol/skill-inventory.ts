import { createHash } from 'node:crypto';
import { sensitive } from './sensitive.ts';

export const SKILL_INVENTORY_LIMITS = Object.freeze({
  roots: 8,
  entries: 256,
  skills: 80,
  headerBytes: 8192,
  wireBytes: 24_576,
  ageMs: 120_000,
});
export type LocalSkill = {
  id: string;
  name: string;
  description: string;
  root: string;
  path: string;
  sha256: string;
  source: 'worker-local';
  ownership: 'local-installation';
};
export type LocalSkills = {
  version: 1;
  status: 'reported' | 'unconfigured';
  checkedAt: number;
  partial: boolean;
  skills: LocalSkill[];
};

export function lenientSkillFields(
  head: string,
): { name: string | undefined; description: string | undefined } | null {
  const fields: Record<string, string> = Object.create(null);
  let key: string | null = null;
  for (const line of head.split('\n')) {
    const top = /^(name|description):[ \t]*(.*)$/.exec(line);
    if (top) {
      if (fields[top[1]!] !== undefined) return null;
      key = top[1]!;
      fields[key] = top[2]!;
    } else if (key && /^[ \t]+\S/.test(line)) fields[key]! += ' ' + line.trim();
    else key = null;
  }
  const clean = (value: string | undefined) =>
    value
      ?.replace(/^[>|][-+]?(?:\s|$)/, '')
      .trim()
      .replace(/^(["'])([\s\S]*)\1$/, '$2')
      .trim();
  return { name: clean(fields.name), description: clean(fields.description) };
}

export function skillSummary(head: string): { name: string; description: string } | null {
  const fields = lenientSkillFields(head);
  const name = fields?.name,
    description = fields?.description;
  if (
    !name ||
    !description ||
    name.length > 80 ||
    description.length > 1024 ||
    /[\x00-\x1f\x7f]/.test(name + description) ||
    sensitive(name + '\n' + description)
  )
    return null;
  if (/^[!&*[{]/.test(name) || /^[!&*[{]/.test(description)) return null;
  return { name, description };
}

export function localSkillId(root: string, path: string, sha256: string): string {
  return createHash('sha256')
    .update(JSON.stringify([root, path, sha256]))
    .digest('hex');
}

export function skillSummaryDigest(name: string, description: string): string {
  return createHash('sha256').update(JSON.stringify({ name, description })).digest('hex');
}

export function sanitizeLocalSkills(value: unknown): LocalSkills | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const input = value as Record<string, unknown>;
  if (Buffer.byteLength(JSON.stringify(input)) > SKILL_INVENTORY_LIMITS.wireBytes + 256)
    return undefined;
  if (
    input.version !== 1 ||
    (input.status !== 'reported' && input.status !== 'unconfigured') ||
    typeof input.checkedAt !== 'number' ||
    !Number.isSafeInteger(input.checkedAt) ||
    input.checkedAt <= 0 ||
    typeof input.partial !== 'boolean' ||
    !Array.isArray(input.skills) ||
    input.skills.length > SKILL_INVENTORY_LIMITS.skills
  )
    return undefined;
  const skills: LocalSkill[] = [];
  for (const raw of input.skills) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const entry = raw as Record<string, unknown>;
    if (
      entry.source !== 'worker-local' ||
      entry.ownership !== 'local-installation' ||
      typeof entry.name !== 'string' ||
      !entry.name.trim() ||
      entry.name.length > 80 ||
      typeof entry.description !== 'string' ||
      !entry.description.trim() ||
      entry.description.length > 1024
    )
      return undefined;
    if (
      typeof entry.root !== 'string' ||
      !entry.root.startsWith('/') ||
      entry.root.length > 4096 ||
      typeof entry.path !== 'string' ||
      !entry.path.startsWith(entry.root + '/') ||
      !entry.path.endsWith('/SKILL.md') ||
      entry.path.length > 4096 ||
      entry.path.split('/').some((p) => p === '.' || p === '..')
    )
      return undefined;
    const sha256 = skillSummaryDigest(entry.name, entry.description);
    const id = localSkillId(entry.root, entry.path, sha256);
    if (
      /[\x00-\x1f\x7f]/.test(entry.name + entry.description + entry.root + entry.path) ||
      sensitive(JSON.stringify(entry)) ||
      entry.sha256 !== sha256 ||
      entry.id !== id
    )
      return undefined;
    skills.push({
      id,
      name: entry.name,
      description: entry.description,
      root: entry.root,
      path: entry.path,
      sha256,
      source: 'worker-local',
      ownership: 'local-installation',
    });
  }
  if (input.status === 'unconfigured' && skills.length) return undefined;
  return {
    version: 1,
    status: input.status,
    checkedAt: input.checkedAt,
    partial: input.partial,
    skills,
  };
}
