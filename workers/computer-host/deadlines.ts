import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { fail } from './errors.ts';
import { CONTAINER_ID, TOKEN } from './labels.ts';
import type { ComputerHost } from '../computer-host.ts';
import type { DeadlineEntry } from './records.ts';

export function timeout(value: unknown): number | null {
  if (value === null) return null;
  if (!Number.isInteger(value) || (value as number) < 1000 || (value as number) > 50 * 60_000)
    throw fail('invalid_timeout', true);
  return value as number;
}

export function loadDeadlines(host: ComputerHost): Record<string, DeadlineEntry> {
  if (!existsSync(host.deadlinePath)) return {};
  if (lstatSync(host.deadlinePath).isSymbolicLink())
    throw new Error('Computer deadline file cannot be a symlink');
  const value = JSON.parse(readFileSync(host.deadlinePath, 'utf8')) as Record<
    string,
    DeadlineEntry
  > | null;
  const result: Record<string, DeadlineEntry> = {};
  for (const [id, entry] of Object.entries(value ?? {})) {
    if (CONTAINER_ID.test(id) && TOKEN.test(entry?.workspace) && Number.isFinite(entry?.at))
      result[id] = { workspace: entry.workspace, at: entry.at };
  }
  return result;
}
export function saveDeadlines(host: ComputerHost): void {
  const temporary = `${host.deadlinePath}.${process.pid}.tmp`;
  const fd = openSync(temporary, 'w', 0o600);
  try {
    writeFileSync(fd, JSON.stringify(host.deadlines));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temporary, host.deadlinePath);
}
export function arm(host: ComputerHost, id: string, workspace: string, ms: number | null): void {
  if (ms === null) {
    host.disarm(id);
    return;
  }
  host.deadlines[id] = { workspace, at: host.now() + ms };
  host.saveDeadlines();
  host.schedule(id, host.deadlines[id]);
}
export function disarm(host: ComputerHost, id: string): void {
  clearTimeout(host.timers.get(id));
  host.timers.delete(id);
  if (Object.hasOwn(host.deadlines, id)) {
    delete host.deadlines[id];
    host.saveDeadlines();
  }
}
