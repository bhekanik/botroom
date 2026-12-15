import YAML from 'yaml';
import { sensitive } from '../trust/index.ts';
import type { SkillMetadata } from './skill-bundles.ts';
import { isScript } from './skill-import.ts';
import type { SkippedFile } from './skill-import.ts';
import {
  USER_SKILL_LIMITS,
  bytes,
  comma,
  fail,
  normalizePath,
  plain,
  slugify,
  textOf,
} from './skill-content.ts';
import type { SkillTextFile } from './skill-content.ts';
import { lenientSkillFields } from '../../workers/protocol/skill-inventory.ts';

const PROTOTYPE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function validateMetadata(value: unknown): SkillMetadata {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value))
    fail('Skill metadata must be a list of fields.');
  assertSafeTree(value);
  if (bytes(JSON.stringify(value)) > USER_SKILL_LIMITS.frontmatter)
    fail('The skill metadata is too large.');
  if (sensitive(JSON.stringify(value)))
    fail(
      'A skill cannot contain recognizable credentials. Remove them and keep secrets out of skill text.',
    );
  return value as SkillMetadata;
}

function frontmatter(source: unknown) {
  const text = textOf(source);
  if (text === null) fail('SKILL.md must be plain text.');
  const match = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n([\s\S]*))?$/.exec(text);
  if (!match)
    fail('SKILL.md must start with a --- frontmatter block holding name and description.');
  if (bytes(match[1]!) > USER_SKILL_LIMITS.frontmatter) fail('The frontmatter is too large.');
  return { head: match[1] as string, body: (match[2] ?? '').replace(/^\n+/, '') };
}

function assertSafeTree(value: unknown, depth = 0): void {
  if (depth > 6) fail('The frontmatter nests too deeply.');
  if (Array.isArray(value)) return value.forEach((v) => assertSafeTree(v, depth + 1));
  if (value && typeof value === 'object')
    for (const key of Object.keys(value)) {
      if (PROTOTYPE_KEYS.has(key)) fail('The frontmatter uses a reserved key.');
      assertSafeTree((value as Record<string, unknown>)[key], depth + 1);
    }
}

export function parseSkillMd(source: unknown) {
  const { head, body } = frontmatter(source),
    warnings: string[] = [];
  let name: unknown, description: unknown;
  const metadata: SkillMetadata = Object.create(null);
  const doc = YAML.parseDocument(head, { schema: 'core', uniqueKeys: true });
  let data: unknown = null;
  if (!doc.errors.length)
    try {
      data = doc.toJS({ maxAliasCount: 0 });
    } catch {}
  if (data === null) {
    ({ name, description } =
      lenientSkillFields(head) ?? fail('The frontmatter repeats name or description.'));
    warnings.push(
      'The frontmatter is not strict YAML (often an unquoted colon), so name and description were read as plain text.',
    );
  } else {
    if (typeof data !== 'object' || Array.isArray(data))
      fail('The frontmatter must be a list of fields like name: and description:.');
    assertSafeTree(data);
    ({ name, description } = data as Record<string, unknown>);
    for (const key of Object.keys(data))
      if (key !== 'name' && key !== 'description')
        metadata[key] = (data as Record<string, unknown>)[key];
  }
  if (typeof name !== 'string' || !name.trim()) fail('The frontmatter needs a text name.');
  if (typeof description !== 'string' || !description.trim())
    fail('The frontmatter needs a text description.');
  const kept = Object.keys(metadata);
  if (kept.length)
    warnings.push(
      `Kept as information only: ${kept
        .slice(0, 8)
        .map((k) => k.slice(0, 40))
        .join(', ')}. A skill cannot grant tools or change settings.`,
    );
  if (slugify(name.trim()) !== name.trim())
    warnings.push(`Saved under the id ${slugify(name.trim()) || '(none)'}.`);
  return { name: name.trim(), description: description.trim(), body, metadata, warnings };
}

export function parseImport(files: unknown) {
  const L = USER_SKILL_LIMITS;
  if (!Array.isArray(files) || !files.length || files.length > L.imports)
    fail(`Import 1–${L.imports} files, including a SKILL.md.`);
  const skipped: SkippedFile[] = [],
    support: SkillTextFile[] = [],
    seen = new Set<string>();
  let main: Record<string, unknown> | null = null;
  for (const entry of files) {
    plain(entry, ['path', 'text'], 'import file');
    const path = normalizePath(entry.path);
    if (!path) {
      skipped.push({ path: String(entry.path).slice(0, 80), reason: 'Not a safe relative path.' });
      continue;
    }
    if (path.toLowerCase() === 'skill.md') {
      if (main) fail('More than one SKILL.md was provided.');
      main = entry;
      continue;
    }
    if (seen.has(path.toLowerCase())) {
      skipped.push({ path, reason: 'Duplicate path.' });
      continue;
    }
    seen.add(path.toLowerCase());
    const text = textOf(entry.text, true);
    if (text === null) skipped.push({ path, reason: 'Not plain text.' });
    else if (bytes(text) > L.file) skipped.push({ path, reason: `Over ${comma(L.file)} bytes.` });
    else if (sensitive(text))
      fail(`${path} contains recognizable credentials. Remove them before importing.`);
    else if (support.length >= L.files)
      skipped.push({ path, reason: `Only ${L.files} support files are kept.` });
    else support.push({ path, text });
  }
  if (!main) fail('No SKILL.md found. Choose the SKILL.md file or paste its text.');
  const parsed = parseSkillMd(main.text);
  const warnings = [...parsed.warnings];
  if (support.some((f) => isScript(f.path)))
    warnings.push('Script files are stored as text only. Botroom never runs them.');
  return {
    name: parsed.name,
    description: parsed.description,
    body: parsed.body,
    metadata: parsed.metadata,
    files: support,
    skipped,
    warnings,
  };
}
