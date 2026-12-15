import { ApiError } from '@/data/api';
import type {
  UserSkillCreate,
  UserSkill as SavedSkill,
  UserSkillList,
  SkillParsed,
  SkillImportPreview,
} from '../../../contracts/generated/api-types.generated.ts';
import { importSkillZip, listMySkills, readMySkill } from '@/data/memory-api';
import { zipSync, type Zippable } from 'fflate';

export const LIMITS = {
  description: 1024,
  body: 81920,
  file: 65536,
  files: 8,
  imports: 40,
  total: 262144,
} as const;
export const IMPORT = {
  upload: 32 * 1024 * 1024,
  file: 10 * 1024 * 1024,
  total: 25 * 1024 * 1024,
  files: 500,
} as const;

export {
  UserSkillListSchema as UserSkillsSchema,
  UserSkillSchema,
  SkillParsedSchema as ParsedSchema,
  SkillImportPreviewSchema as ImportPreviewSchema,
} from '../../../contracts/generated/client.generated.mjs';
export type ImportPreview = SkillImportPreview;
export type BundleFileInfo = SavedSkill['bundleFiles'][number];
export type UserSkillSummary = UserSkillList['skills'][number];
export type UserSkill = SavedSkill;
export type ParsedSkill = SkillParsed;
type SkillFileBody = NonNullable<UserSkillCreate['files']>[number];

export const slugify = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/, '');

export const userSkillsKey = ['user-skills'] as const;
export const userSkillsQuery = {
  queryKey: userSkillsKey,
  queryFn: ({ signal }: { signal: AbortSignal }) => listMySkills(signal),
  retry: false,
};
export const userSkillQuery = (skillId: string) => ({
  queryKey: [...userSkillsKey, skillId] as const,
  queryFn: ({ signal }: { signal: AbortSignal }) => readMySkill(skillId, signal),
  retry: false,
});

export function onForBot(scope: UserSkillSummary['scope'], botId: string): boolean {
  return Object.hasOwn(scope.bots, botId) ? scope.bots[botId] === true : scope.all;
}

const enc = new TextEncoder();
export const byteLength = (value: string) => enc.encode(value).length;

export type Picked = { files: SkillFileBody[]; skipped: { path: string; reason: string }[] };
type PickResult = SkillFileBody | Picked['skipped'][number];

async function readSkillFile(file: File, path: string): Promise<PickResult> {
  try {
    return { path, text: await file.text() };
  } catch {
    return { path, reason: 'Couldn’t be read.' };
  }
}

export async function readPicked(list: FileList | File[]): Promise<Picked> {
  const all = Array.from(list);
  const dropRoot = all.length > 0 && all.every((file) => file.webkitRelativePath.includes('/'));
  const picks: (Promise<PickResult> | PickResult)[] = [];
  for (const file of all) {
    const rel = file.webkitRelativePath || file.name;
    const path = dropRoot ? rel.split('/').slice(1).join('/') : rel;
    if (path.split('/').some((part) => part.startsWith('.'))) continue;
    if (picks.length >= LIMITS.imports) {
      picks.push({ path, reason: 'Too many files.' });
      continue;
    }
    const isMain = path.toLowerCase() === 'skill.md';
    if (file.size > (isMain ? LIMITS.body + 8192 : LIMITS.file)) {
      picks.push({
        path,
        reason: `Over ${(isMain ? LIMITS.body : LIMITS.file).toLocaleString()} bytes.`,
      });
      continue;
    }
    picks.push(readSkillFile(file, path));
  }
  const files: SkillFileBody[] = [];
  const skipped: Picked['skipped'] = [];
  for (const pick of await Promise.all(picks)) {
    if ('text' in pick) files.push(pick);
    else skipped.push(pick);
  }
  return { files, skipped };
}

const MB = 1024 * 1024;
export const megabytes = (n: number) =>
  `${(n / MB).toLocaleString(undefined, { maximumFractionDigits: n < MB ? 2 : 1 })} MB`;
export const sizeLabel = (n: number) =>
  n < 1024
    ? `${n.toLocaleString()} bytes`
    : n < MB
      ? `${Math.ceil(n / 1024).toLocaleString()} KB`
      : megabytes(n);

export type Zipped = { zip: Blob; skipped: { path: string; reason: string }[] };
export async function zipFolder(list: FileList | File[]): Promise<Zipped> {
  const files = Array.from(list).sort((a, b) =>
    (a.webkitRelativePath || a.name).localeCompare(b.webkitRelativePath || b.name),
  );
  const included: { path: string; file: File }[] = [];
  const skipped: Zipped['skipped'] = [];
  let total = 0;
  for (const file of files) {
    const path = file.webkitRelativePath || file.name;
    if (path.split('/').some((part) => part.startsWith('.'))) continue;
    if (file.size > IMPORT.file) {
      skipped.push({ path, reason: `Over ${megabytes(IMPORT.file)}.` });
      continue;
    }
    if (total + file.size > IMPORT.total) {
      skipped.push({ path, reason: `Over the ${megabytes(IMPORT.total)} skill total.` });
      continue;
    }
    total += file.size;
    included.push({ path, file });
  }
  const entries = await Promise.all(
    included.map(async ({ path, file }): Promise<[string, Zippable[string]]> => [
      path,
      [new Uint8Array(await file.arrayBuffer()), { level: 0 }],
    ]),
  );
  const tree: Zippable = Object.fromEntries(entries);
  return { zip: new Blob([zipSync(tree)], { type: 'application/zip' }), skipped };
}

export async function uploadSkillZip(zip: Blob): Promise<ImportPreview> {
  if (zip.size > IMPORT.upload)
    throw new ApiError(
      `The zip is ${megabytes(zip.size)}; the limit is ${megabytes(IMPORT.upload)}. Remove large data files and try again.`,
    );
  return importSkillZip(zip);
}

export const newActionId = () => `ui-${crypto.randomUUID()}`;
