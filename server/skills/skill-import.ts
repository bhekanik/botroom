import yauzl from 'yauzl';
import type { Entry, ZipFile } from 'yauzl';
import { sensitive } from '../trust/index.ts';

export type SkillFileKind = 'asset' | 'script' | 'reference' | 'other';
export type ZipSkillFile = {
  path: string;
  bytes: Buffer;
  text: string | null;
  kind: SkillFileKind;
};
export type SkippedFile = { path: string; reason: string };
export type SkillZip = {
  skillMd: string;
  files: ZipSkillFile[];
  skipped: SkippedFile[];
  total: number;
};

const MIB = 1024 * 1024;
export const IMPORT_LIMITS = Object.freeze({
  upload: 32 * MIB,
  entries: 10_000,
  files: 500,
  file: 10 * MIB,
  total: 25 * MIB,
  skillMd: 96 * 1024,
  path: 240,
  depth: 12,
  part: 120,
  skipped: 100,
});

export const SCRIPT_EXT =
  /\.(?:sh|bash|zsh|fish|py|rb|pl|php|js|mjs|cjs|ts|mts|cts|ps1|psm1|bat|cmd|command|lua|go|rs|swift|applescript|scpt)$/i;
export const isScript = (path: string) => /^scripts\//i.test(path) || SCRIPT_EXT.test(path);
const REFERENCE = /^references\/|\.(?:md|markdown|mdx|txt|rst)$/i;
export const kindOf = (path: string, text: boolean): SkillFileKind =>
  !text ? 'asset' : isScript(path) ? 'script' : REFERENCE.test(path) ? 'reference' : 'other';

const fail: (message: string) => never = (message) => {
  throw new Error(message);
};
export const mb = (n: number) =>
  `${(n / MIB).toLocaleString(undefined, { maximumFractionDigits: 1 })} MB`;
const decoder = new TextDecoder('utf-8', { fatal: true });
export function asText(bytes: Uint8Array): string | null {
  let text: string;
  try {
    text = decoder.decode(bytes);
  } catch {
    return null;
  }
  return /[\u0000-\u0008\u000e-\u001a\u001c-\u001f]/.test(text) ? null : text.replace(/^﻿/, '');
}

const isSymlink = (entry: Entry) => ((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000;
const JUNK = /^(?:__MACOSX\/|.*(?:^|\/)\.DS_Store$)/;

function checkPath(path: string): string | null {
  const parts = path.split('/');
  if (path.length > IMPORT_LIMITS.path || parts.length > IMPORT_LIMITS.depth)
    return 'Path is too long or too deep.';
  if (
    parts.some(
      (part) =>
        !part ||
        part.length > IMPORT_LIMITS.part ||
        part === '.' ||
        /[\u0000-\u001f\u007f]/.test(part),
    )
  )
    return 'Not a safe relative path.';
  if (parts.some((part) => part.startsWith('.'))) return 'Hidden file or folder.';
  return null;
}

async function inflate(zip: ZipFile, entry: Entry, limit: number): Promise<Buffer> {
  const stream = await zip.openReadStreamPromise(entry),
    chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of stream) {
    length += chunk.length;
    if (length > limit) {
      stream.destroy();
      fail('An entry is larger than it declared.');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, length);
}

export async function readSkillZip(buffer: unknown): Promise<SkillZip> {
  const L = IMPORT_LIMITS;
  if (!Buffer.isBuffer(buffer) || !buffer.length) fail('The upload is empty.');
  if (buffer.length > L.upload)
    fail(`The zip is ${mb(buffer.length)}; the limit is ${mb(L.upload)}.`);
  let zip: ZipFile;
  try {
    zip = await yauzl.fromBufferPromise(buffer, {
      strictFileNames: true,
      validateEntrySizes: true,
    });
  } catch {
    fail('That file isn’t a zip Botroom can read.');
  }
  if (zip.entryCount > L.entries)
    fail(
      `The zip holds ${zip.entryCount.toLocaleString()} entries; the limit is ${L.entries.toLocaleString()}.`,
    );
  const entries: Entry[] = [];
  try {
    for await (const entry of zip.eachEntry())
      if (!entry.fileName.endsWith('/') && !JUNK.test(entry.fileName)) entries.push(entry);
  } catch (error) {
    fail(
      /absolute path|invalid relative path|invalid characters/.test((error as Error).message)
        ? 'The zip contains an unsafe file path (an absolute path or ..). Nothing was imported.'
        : 'The zip is damaged and can’t be read.',
    );
  }
  const isMain = (name: string) => name.toLowerCase() === 'skill.md';
  let prefix = '';
  if (!entries.some((e) => isMain(e.fileName))) {
    const tops = new Set(entries.map((e) => e.fileName.split('/')[0]));
    const [top] = tops;
    if (
      tops.size !== 1 ||
      !entries.some(
        (e) => isMain(e.fileName.slice(top!.length + 1)) && e.fileName.startsWith(`${top}/`),
      )
    )
      fail('No SKILL.md at the top of the zip, or inside its one top folder.');
    prefix = `${top}/`;
  }
  const files: ZipSkillFile[] = [],
    skipped: SkippedFile[] = [];
  let skillMd: string | null = null,
    total = 0;
  const skip = (path: string, reason: string) => {
    skipped.push({ path: path.slice(0, 160), reason });
  };
  entries.sort((a, b) => (a.fileName < b.fileName ? -1 : 1));
  for (const entry of entries) {
    const path = entry.fileName.slice(prefix.length);
    if (isMain(path)) {
      if (skillMd !== null) fail('The zip has more than one SKILL.md at its top.');
      if (isSymlink(entry) || entry.isEncrypted()) fail('SKILL.md must be a plain file.');
      if (entry.uncompressedSize > L.skillMd)
        fail(
          `SKILL.md is ${entry.uncompressedSize.toLocaleString()} bytes; the limit is ${L.skillMd.toLocaleString()}.`,
        );
      skillMd = asText(
        await inflate(zip, entry, L.skillMd).catch(() =>
          fail('The zip is damaged and can’t be read.'),
        ),
      );
      if (skillMd === null) fail('SKILL.md must be plain text.');
      continue;
    }
    const problem = checkPath(path);
    if (problem) {
      skip(path, problem);
      continue;
    }
    if (isSymlink(entry)) {
      skip(path, 'Symbolic link.');
      continue;
    }
    if (entry.isEncrypted()) {
      skip(path, 'Encrypted.');
      continue;
    }
    if (entry.uncompressedSize > L.file) {
      skip(path, `Over ${mb(L.file)}.`);
      continue;
    }
    if (files.some((f) => f.path.toLowerCase() === path.toLowerCase())) {
      skip(path, 'Duplicate path.');
      continue;
    }
    if (files.length >= L.files) {
      skip(path, `Only ${L.files} files are kept.`);
      continue;
    }
    if (total + entry.uncompressedSize > L.total) {
      skip(path, `Over the ${mb(L.total)} skill total.`);
      continue;
    }
    const bytes = await inflate(zip, entry, entry.uncompressedSize).catch(() =>
      fail('The zip is damaged and can’t be read.'),
    );
    const text = asText(bytes);
    if (text !== null && sensitive(text)) {
      skip(path, 'Looks like it holds a credential.');
      continue;
    }
    total += bytes.length;
    files.push({ path, bytes, text, kind: kindOf(path, text !== null) });
  }
  if (skillMd === null) fail('No SKILL.md at the top of the zip.');
  const shown = skipped.slice(0, L.skipped);
  if (skipped.length > shown.length)
    shown.push({
      path: '…',
      reason: `${(skipped.length - shown.length).toLocaleString()} more not imported.`,
    });
  return { skillMd, files, skipped: shown, total };
}
