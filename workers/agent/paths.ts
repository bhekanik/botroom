import { accessSync, constants, lstatSync, realpathSync, statSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { homedir, userInfo } from 'node:os';
import { validName } from './names.ts';
import type { WorkerConfig } from './config.ts';

export function absolute(value: unknown, label: string) {
  if (typeof value !== 'string' || value.includes('\0') || !isAbsolute(value))
    throw new Error(`${label} must be an absolute path`);
  return value;
}
export function executable(value: unknown) {
  const path = absolute(value, 'Executable');
  if (!statSync(path).isFile()) throw new Error('Executable must be a file');
  accessSync(path, constants.X_OK);
  const resolved = realpathSync(path);
  return basename(resolved) === basename(path) ? resolved : path;
}
function within(root: string, path: string) {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
}

export function resolveWorkspace(config: WorkerConfig, id: unknown, cwd: unknown = '.') {
  if (!validName(id) || !Object.hasOwn(config.workspaces, id))
    throw new Error('Workspace ID is not configured');
  const root = config.workspaces[id]!;
  if (realpathSync(root) !== root) throw new Error('Configured workspace root changed');
  if (typeof cwd !== 'string' || cwd.length > 4096 || cwd.includes('\0') || isAbsolute(cwd))
    throw new Error('cwd must be a relative workspace directory');
  const path = realpathSync(resolve(root, cwd));
  if (!within(root, path) || !statSync(path).isDirectory())
    throw new Error('cwd escapes the approved workspace');
  return path;
}

export function loginShell(info = userInfo(), env = process.env) {
  for (const candidate of [info?.shell, env.SHELL, '/bin/sh']) {
    if (typeof candidate !== 'string' || !isAbsolute(candidate)) continue;
    try {
      accessSync(candidate, constants.X_OK);
      if (statSync(candidate).isFile()) return candidate;
    } catch {}
  }
  throw new Error('No executable login shell found');
}

export function resolveHostDirectory(cwd: unknown, home = homedir()) {
  if (
    cwd !== undefined &&
    (typeof cwd !== 'string' ||
      cwd.length > 4096 ||
      cwd.includes('\0') ||
      !/^(\/|~(\/|$))/.test(cwd))
  )
    throw new Error('cwd must be an absolute or ~/ folder');
  const path =
    cwd === undefined || cwd === '~' ? home : cwd.startsWith('~/') ? join(home, cwd.slice(2)) : cwd;
  const real = realpathSync(path);
  if (!statSync(real).isDirectory()) throw new Error('cwd must be a directory');
  return real;
}

export function resolveFilePath(
  config: WorkerConfig,
  workspaceId: unknown,
  path: unknown,
  action: unknown,
) {
  const root = resolveWorkspace(config, workspaceId);
  const stateRoot = realpathSync(config.stateDir);
  if (
    typeof path !== 'string' ||
    path.length > 4096 ||
    path.includes('\0') ||
    path.includes('\\') ||
    isAbsolute(path) ||
    path.split('/').includes('..')
  )
    throw new Error('File path must be relative without traversal');
  const segments = path.split('/').filter((segment) => segment && segment !== '.');
  if (!segments.length && action !== 'list') throw new Error('File path must name a file');
  let current = root;
  if (within(stateRoot, current)) throw new Error('File transfer cannot access worker state');
  for (let index = 0; index < segments.length; index++) {
    current = resolve(current, segments[index]!);
    if (within(stateRoot, current)) throw new Error('File transfer cannot access worker state');
    let stat;
    try {
      stat = lstatSync(current);
    } catch (error) {
      if (
        (error as NodeJS.ErrnoException).code === 'ENOENT' &&
        action === 'write' &&
        index === segments.length - 1
      )
        return current;
      throw error;
    }
    if (stat.isSymbolicLink()) throw new Error('File operations do not follow symlinks');
    if (!within(root, realpathSync(current)))
      throw new Error('File path escapes the approved workspace');
    if (index !== segments.length - 1 && !stat.isDirectory())
      throw new Error('File parent must be a directory');
  }
  return current;
}
