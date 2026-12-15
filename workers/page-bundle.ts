import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  readdirSync,
  realpathSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { PAGE_BUNDLE, pageFileType, pagePathProblem } from './protocol/pages-files.ts';
import type { Stats } from 'node:fs';

type PageFile = { path: string; size: number; absolute: string; ino: number; dev: number };
export type PageBundleRequest = {
  home: string;
  path: unknown;
  emit: (chunk: Buffer) => unknown;
  signal?: AbortSignal;
};
export type PageBundleManifest = {
  kind: 'file' | 'folder';
  files: { path: string; bytes: number }[];
  skipped: string[];
  skippedCount: number;
  bytes: number;
  chunks: number;
  hash: string;
};

export const PAGE_CHUNK_BYTES = 36 * 1024;
const LIMIT_MB = PAGE_BUNDLE.bytes / 1024 / 1024;
const fail: (message: string) => Error = (message) => new Error(message);

function locate(home: string, input: unknown) {
  if (typeof input !== 'string' || !input.trim() || input.length > 1000 || /[\0\\]/.test(input))
    throw fail('Give a path inside your home folder, such as site/ or report.html.');
  if (input.split('/').includes('..'))
    throw fail('A page path cannot contain “..”. Give a path inside your home folder.');
  const root = realpathSync(home);
  let target: string;
  if (input === '~' || input.startsWith('~/')) target = resolve(root, input.slice(2));
  else if (isAbsolute(input)) {
    const base = [home, root].find(
      (candidate) => input === candidate || input.startsWith(`${candidate}${sep}`),
    );
    target = base ? resolve(root, relative(base, input)) : resolve(input);
  } else target = resolve(root, input);
  const inside = relative(root, target);
  if (inside.startsWith('..') || isAbsolute(inside))
    throw fail(
      'That path is outside your home folder. A page can be made only from files in your home folder.',
    );
  return { root, target, inside };
}

function checkRoute(root: string, inside: string) {
  let current = root;
  for (const part of inside.split(sep).filter(Boolean)) {
    current = join(current, part);
    let stat: Stats;
    try {
      stat = lstatSync(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        throw fail(`There is nothing at “${inside}” in your home folder.`);
      throw error;
    }
    if (stat.isSymbolicLink())
      throw fail(
        `“${part}” is a symlink. Publish the real folder or file, or copy it to a new place first.`,
      );
  }
}

function listFolder(root: string) {
  const files: PageFile[] = [],
    skipped: string[] = [];
  let total = 0,
    seen = 0;
  const walk = (directory: string, prefix: string, depth: number) => {
    if (depth > PAGE_BUNDLE.depth)
      throw fail(`The folder goes deeper than ${PAGE_BUNDLE.depth} levels. Flatten it.`);
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : 1,
    )) {
      if (++seen > PAGE_BUNDLE.entriesSeen)
        throw fail(
          `The folder holds more than ${PAGE_BUNDLE.entriesSeen} items. Publish only the files the page needs.`,
        );
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      const problem = pagePathProblem(path);
      if (problem) throw fail(problem);
      const absolute = join(directory, entry.name),
        stat = lstatSync(absolute);
      if (stat.isSymbolicLink())
        throw fail(
          `“${path}” is a symlink. A page folder cannot hold links, because they can point outside it. Copy the real file in.`,
        );
      if (stat.isDirectory()) {
        walk(absolute, path, depth + 1);
        continue;
      }
      if (!stat.isFile()) throw fail(`“${path}” is not a regular file.`);
      if (!pageFileType(path)) {
        skipped.push(path);
        continue;
      }
      if (files.length >= PAGE_BUNDLE.files)
        throw fail(
          `The folder holds more than ${PAGE_BUNDLE.files} page files. Publish only the files the page needs.`,
        );
      total += stat.size;
      if (total > PAGE_BUNDLE.bytes)
        throw fail(`The folder is larger than ${LIMIT_MB} MB. Make the page smaller.`);
      files.push({ path, size: stat.size, absolute, ino: stat.ino, dev: stat.dev });
    }
  };
  walk(root, '', 1);
  return { files, skipped };
}

export async function readPageBundle({
  home,
  path,
  emit,
  signal,
}: PageBundleRequest): Promise<PageBundleManifest> {
  const { root, target, inside } = locate(home, path);
  if (!inside)
    throw fail('Give a folder or a file inside your home folder, not the home folder itself.');
  checkRoute(root, inside);
  const stat = lstatSync(target);
  let kind: PageBundleManifest['kind'],
    files: PageFile[],
    skipped: string[] = [];
  if (stat.isFile()) {
    const name = basename(target),
      problem = pagePathProblem(name);
    if (problem) throw fail(problem);
    if (!/\.(html?|md)$/i.test(name))
      throw fail(
        'A single file for a page must be an .html or .md file. Publish a folder for anything else.',
      );
    if (stat.size > PAGE_BUNDLE.bytes) throw fail(`That file is larger than ${LIMIT_MB} MB.`);
    kind = 'file';
    files = [{ path: name, size: stat.size, absolute: target, ino: stat.ino, dev: stat.dev }];
  } else if (stat.isDirectory()) {
    kind = 'folder';
    ({ files, skipped } = listFolder(target));
    if (!files.some((file) => file.path === 'index.html'))
      throw fail(
        'The folder needs an index.html at its top level. That is the page the link opens.',
      );
  } else throw fail('That path is not a regular file or a folder.');

  const hash = createHash('sha256');
  let total = 0,
    chunks = 0;
  for (const file of files) {
    if (signal?.aborted) throw fail('Cancelled before the page was read.');
    let fd: number;
    try {
      fd = openSync(
        file.absolute,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
    } catch (error) {
      if (
        (error as NodeJS.ErrnoException).code === 'ELOOP' ||
        (error as NodeJS.ErrnoException).code === 'ENOENT'
      )
        throw fail(
          `“${file.path}” changed while it was being read. Try again when nothing is writing to the folder.`,
        );
      throw error;
    }
    try {
      const opened = fstatSync(fd);
      if (
        !opened.isFile() ||
        opened.size !== file.size ||
        opened.ino !== file.ino ||
        opened.dev !== file.dev
      )
        throw fail(
          `“${file.path}” changed while it was being read. Try again when nothing is writing to the folder.`,
        );
      let left = file.size;
      while (left > 0) {
        if (signal?.aborted) throw fail('Cancelled before the page was read.');
        const buffer = Buffer.allocUnsafe(Math.min(PAGE_CHUNK_BYTES, left));
        const count = readSync(fd, buffer, 0, buffer.length, null);
        if (count === 0)
          throw fail(
            `“${file.path}” changed while it was being read. Try again when nothing is writing to the folder.`,
          );
        const part = buffer.subarray(0, count);
        total += count;
        left -= count;
        if (total > PAGE_BUNDLE.bytes)
          throw fail(`The folder is larger than ${LIMIT_MB} MB. Make the page smaller.`);
        hash.update(part);
        if ((await emit(part)) === false)
          throw fail(
            'The connection to Botroom dropped while the page was sent. Nothing was published. Try again.',
          );
        chunks++;
      }
    } finally {
      closeSync(fd);
    }
  }
  const manifest: PageBundleManifest = {
    kind,
    files: files.map(({ path: filePath, size }) => ({ path: filePath, bytes: size })),
    skipped: skipped.slice(0, 20),
    skippedCount: skipped.length,
    bytes: total,
    chunks,
    hash: hash.digest('hex'),
  };
  if (Buffer.byteLength(JSON.stringify(manifest)) > 56 * 1024)
    throw fail(
      'The file names in the folder are too long to list. Shorten them or publish fewer files.',
    );
  return manifest;
}
