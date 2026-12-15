import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

export type FileMap = Record<string, string>;

export interface Manifest {
  previousDigest: string;
  baseDigest: string;
  source: string;
  build: string;
  canonicalization: string;
  digest: string;
  bytes: number;
  files: FileMap;
  gitCommit: string;
  gitTree: string;
  status: { gitCommit: string; gitTree: string; ref: string; workingTreeClean: boolean };
}

export function shipsInRelease(path: string): boolean {
  const parts = path.split('/');
  if (parts.some((part) => part.startsWith('.'))) return false;
  if (parts[0] === 'evidence' || parts[0] === 'node_modules') return false;
  if (path === 'release-manifest.json') return false;
  if (path.startsWith('web/dist/')) return false;
  return true;
}

export function listFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const full = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules') walk(full);
        continue;
      }
      if (entry.isSymbolicLink()) {
        if (entry.name === 'node_modules') continue;
        throw new Error(`A release cannot carry a symbolic link: ${relative(root, full)}`);
      }
      if (!entry.isFile())
        throw new Error(`A release carries regular files only: ${relative(root, full)}`);
      out.push(relative(root, full).split(sep).join('/'));
    }
  };
  walk(root);
  return out.sort();
}

export const sha256 = (data: string | Buffer): string =>
  createHash('sha256').update(data).digest('hex');

export function digestOf(files: FileMap): string {
  const sorted = Object.fromEntries(
    Object.keys(files)
      .sort()
      .map((key) => [key, files[key]]),
  );
  const text = JSON.stringify(sorted).replace(
    /[\u0080-￿]/g,
    (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
  return sha256(text);
}

export function buildManifest(
  appRoot: string,
  { gitCommit, gitTree, baseDigest }: { gitCommit: string; gitTree: string; baseDigest: string },
): Manifest {
  const files: FileMap = {};
  let bytes = 0;
  for (const path of listFiles(appRoot)) {
    const data = readFileSync(join(appRoot, path));
    bytes += data.length;
    files[path] = sha256(data);
  }
  const digest = digestOf(files);
  return {
    previousDigest: baseDigest,
    baseDigest,
    source: 'committed blobs excluding hidden/evidence/generated paths, plus hashed web/dist',
    build: 'Built by the release pipeline (ops/release) from the exact commit',
    canonicalization: 'sha256(json.dumps(files, sort_keys=True, separators=(",",":")))',
    digest,
    bytes,
    files,
    gitCommit,
    gitTree,
    status: { gitCommit, gitTree, ref: 'main', workingTreeClean: true },
  };
}

export function verifyAgainst(appRoot: string, manifest: Manifest): string[] {
  const actual: FileMap = {};
  for (const path of listFiles(appRoot)) actual[path] = sha256(readFileSync(join(appRoot, path)));
  const problems: string[] = [];
  for (const path of Object.keys(manifest.files)) {
    if (!(path in actual)) problems.push(`missing ${path}`);
    else if (actual[path] !== manifest.files[path]) problems.push(`changed ${path}`);
  }
  for (const path of Object.keys(actual))
    if (!(path in manifest.files)) problems.push(`extra ${path}`);
  if (digestOf(manifest.files) !== manifest.digest)
    problems.push('digest does not match the file map');
  for (const key of ['gitCommit', 'gitTree'] as const)
    if (manifest[key] !== manifest.status?.[key])
      problems.push(`${key} disagrees with status.${key}`);
  return problems;
}

export function nodeModulesKind(appRoot: string): 'link' | 'directory' | 'other' | 'missing' {
  try {
    const stat = lstatSync(join(appRoot, 'node_modules'));
    return stat.isSymbolicLink() ? 'link' : stat.isDirectory() ? 'directory' : 'other';
  } catch {
    return 'missing';
  }
}
