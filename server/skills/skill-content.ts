import { sensitive } from '../trust/index.ts';

export type SkillTextFile = { path: string; text: string };
export type SkillContentInput = {
  name?: unknown;
  description?: unknown;
  body?: unknown;
  files?: unknown;
};
export type SkillContent = {
  name: string;
  description: string;
  body: string;
  files: SkillTextFile[];
  bytes: number;
};

export const USER_SKILL_LIMITS = Object.freeze({
  name: 80,
  description: 1024,
  body: 81920,
  files: 8,
  file: 65536,
  total: 262144,
  skills: 100,
  versions: 100,
  path: 120,
  imports: 40,
  frontmatter: 8192,
});
const PATH_PART = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
export const bytes = (text: string) => Buffer.byteLength(text);
export const fail: (message: string) => never = (message) => {
  throw new Error(message);
};
export const comma = (n: number) => n.toLocaleString();

export function plain(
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
const hasControl = (value: string) => /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);

export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/, '');
}

export function normalizePath(raw: unknown): string | null {
  if (
    typeof raw !== 'string' ||
    !raw ||
    raw.length > USER_SKILL_LIMITS.path ||
    raw.includes('\\') ||
    hasControl(raw)
  )
    return null;
  const parts = raw.split('/');
  if (parts.length > 4 || !parts.every((part) => PATH_PART.test(part) && part !== '..'))
    return null;
  return parts.join('/');
}

export function textOf(value: unknown, strict = false): string | null {
  if (typeof value !== 'string' || value.includes('\u0000') || (strict && value.includes('\ufffd')))
    return null;
  return value.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
}
export function validateContent(input: SkillContentInput): SkillContent {
  plain(input, ['name', 'description', 'body', 'files'], 'skill');
  const L = USER_SKILL_LIMITS;
  if (
    typeof input.name !== 'string' ||
    !input.name.trim() ||
    input.name.trim().length > L.name ||
    hasControl(input.name)
  )
    fail(`Name must be 1–${L.name} characters.`);
  const name = input.name.trim();
  if (!slugify(name)) fail('Name needs at least one letter or number.');
  if (
    typeof input.description !== 'string' ||
    !input.description.trim() ||
    hasControl(input.description.replace(/\n/g, ' '))
  )
    fail('Description is required: say when a bot should use this skill.');
  const description = input.description.trim().replace(/\s*\n\s*/g, ' ');
  if (description.length > L.description)
    fail(
      `Description is ${comma(description.length)} characters; the limit is ${comma(L.description)}. Shorten it.`,
    );
  const body = textOf(input.body);
  if (body === null || !body.trim()) fail('Instructions are required and must be plain text.');
  if (bytes(body) > L.body)
    fail(`Instructions are ${comma(bytes(body))} bytes; the limit is ${comma(L.body)}.`);
  const filesIn = input.files ?? [];
  if (!Array.isArray(filesIn) || filesIn.length > L.files)
    fail(`At most ${L.files} support files.`);
  const seen = new Set<string>(),
    files: SkillTextFile[] = [];
  let total = bytes(body);
  for (const file of filesIn) {
    plain(file, ['path', 'text'], 'support file');
    const path = normalizePath(file.path);
    if (!path || path.toLowerCase() === 'skill.md')
      fail('Support file paths must be relative, like references/notes.md.');
    if (seen.has(path.toLowerCase())) fail(`Support file ${path} appears twice.`);
    seen.add(path.toLowerCase());
    const text = textOf(file.text, true);
    if (text === null) fail(`${path} is not plain text.`);
    if (bytes(text) > L.file)
      fail(`${path} is ${comma(bytes(text))} bytes; the limit is ${comma(L.file)}.`);
    total += bytes(text);
    files.push({ path, text });
  }
  if (total > L.total)
    fail(`The skill is ${comma(total)} bytes in all; the limit is ${comma(L.total)}.`);
  if ([name, description, body, ...files.map((f) => f.path + '\n' + f.text)].some(sensitive))
    fail(
      'A skill cannot contain recognizable credentials. Remove them and keep secrets out of skill text.',
    );
  return { name, description, body, files, bytes: total };
}
