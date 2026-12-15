import { constants } from 'node:fs';
import { access, chown, open, readFile, stat, unlink, type FileHandle } from 'node:fs/promises';
import { hostname as osHostname } from 'node:os';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const held = new Set<string>();
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const SQLITE_BUSY = 5;

type Kill = (pid: number, signal: 0) => void;
type Owner = { pid: number; host: string | undefined };
type KernelLockOptions = {
  pid: number;
  hostname: string;
  kill: Kill;
  waitMs: number;
  now: () => number;
  wait: (ms: number) => Promise<void>;
};
export type CoordinatorLockOptions = Partial<KernelLockOptions> & {
  log?: (message: string) => void;
};
export type CoordinatorLock = { release(): Promise<void> };

function alive(pid: number, kill: Kill): boolean {
  try {
    kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
    if ((error as NodeJS.ErrnoException).code === 'EPERM') return true;
    throw error;
  }
}

function parse(text: string): Owner | null {
  const match = /^(\d+)(?: (.+))?$/.exec(text);
  const pid = match ? Number(match[1]) : NaN;
  return Number.isSafeInteger(pid) && pid > 0 ? { pid, host: match?.[2] } : null;
}

const otherHost = (owner: Owner) =>
  `Another coordinator on ${owner.host} may own this data directory (pid ${owner.pid}). Its liveness can't be checked from here; if it is gone, remove coordinator.lock.`;
const owned = 'Another coordinator owns this data directory.';

async function checkWritable(path: string): Promise<void> {
  if (process.getuid?.() === 0) {
    const [directory, file] = await Promise.all([stat(dirname(path)), stat(path)]);
    if (file.uid !== directory.uid || file.gid !== directory.gid)
      await chown(path, directory.uid, directory.gid);
  }
  try {
    await access(path, constants.W_OK);
  } catch (error) {
    throw new Error(
      `Can't lock ${path}: this user can't write it, so its lock would exclude no one. Give it to the coordinator's user (chown) and start again.`,
      { cause: error },
    );
  }
}

function tryLock(db: DatabaseSync, path: string): boolean {
  try {
    db.exec('BEGIN EXCLUSIVE');
    return true;
  } catch (error) {
    if ((error as { errcode?: unknown }).errcode === SQLITE_BUSY) return false;
    throw new Error(`Can't lock ${path}: ${(error as Error).message}`, { cause: error });
  }
}

async function takeKernelLock(
  heldPath: string,
  lockPath: string,
  { pid, hostname, kill, waitMs, now, wait }: KernelLockOptions,
): Promise<DatabaseSync> {
  const db = new DatabaseSync(heldPath, { timeout: 0 });
  try {
    for (const deadline = now() + 2 * waitMs; ; await wait(25)) {
      if (tryLock(db, heldPath)) {
        await checkWritable(heldPath);
        return db;
      }
      const owner = parse(
        await readFile(lockPath, 'utf8').then(
          (text) => text.trim(),
          (error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') return '';
            throw error;
          },
        ),
      );
      if (owner && owner.host !== undefined && owner.host !== hostname)
        throw new Error(otherHost(owner));
      if (owner && (owner.pid === pid || alive(owner.pid, kill))) throw new Error(owned);
      if (now() >= deadline)
        throw new Error(
          `Another process holds ${heldPath} and its holder may still be starting, but it has not written coordinator.lock. Find it with: lsof ${heldPath}`,
        );
    }
  } catch (error) {
    db.close();
    throw error;
  }
}

export async function acquireCoordinatorLock(
  lockPath: string,
  {
    pid = process.pid,
    hostname = osHostname(),
    kill = process.kill.bind(process),
    log = console.warn,
    waitMs = 5000,
    now = Date.now,
    wait = sleep,
  }: CoordinatorLockOptions = {},
): Promise<CoordinatorLock> {
  const identity = `${pid} ${hostname}`;
  const heldPath = `${lockPath}.held`;
  const db = await takeKernelLock(heldPath, lockPath, { pid, hostname, kill, waitMs, now, wait });
  try {
    let lock: FileHandle;
    try {
      lock = await open(lockPath, 'wx', 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const text = (await readFile(lockPath, 'utf8')).trim();
      const owner = parse(text);
      if (text !== '' && !owner)
        throw new Error('Coordinator lock is invalid. Inspect it before removing it.');
      if (owner) {
        if (owner.host !== undefined && owner.host !== hostname) throw new Error(otherHost(owner));
        const ours = owner.pid === pid && held.has(lockPath);
        if (ours || (owner.pid !== pid && alive(owner.pid, kill))) throw new Error(owned);
      }
      log(
        owner
          ? `Taking over stale coordinator.lock left by pid ${owner.pid}, which is no longer running.`
          : 'Taking over an empty coordinator.lock left by a start that never finished.',
      );
      await unlink(lockPath);
      lock = await open(lockPath, 'wx', 0o600);
    }
    await lock.writeFile(identity);
    held.add(lockPath);
    return {
      async release() {
        held.delete(lockPath);
        try {
          await lock.close();
          await unlink(lockPath).catch((error: NodeJS.ErrnoException) => {
            if (error.code !== 'ENOENT') throw error;
          });
        } finally {
          db.close();
        }
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
