#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const VITE_IDLE_MS = 2 * 60 * 60 * 1000;

export interface ProcessEntry {
  pid: number;
  ppid: number;
  command: string;
}
export interface SeenVite {
  command: string;
  activeAt: number;
}
export interface Stop {
  pid: number;
  reason: string;
}

const ORPHANS: [string, (command: string) => boolean][] = [
  ['test fixture launcher', (command) => command.includes('e2e/start-fixtures.mjs')],
  ['test fixture', (command) => command.includes('e2e/fixture-server.mjs')],
  [
    'test browser',
    (command) =>
      command.includes('playwright_chromiumdev_profile') &&
      command.includes('--remote-debugging-pipe') &&
      !command.includes('--type='),
  ],
  ['Swift test helper', (command) => command.includes('swiftpm-testing-helper')],
];
const isVite = (command: string) => /node_modules\/\.bin\/vite(\s|$)/.test(command);

export function plan({
  processes,
  clients,
  seen,
  now,
}: {
  processes: ProcessEntry[];
  clients: Record<number, number>;
  seen: Record<number, SeenVite>;
  now: number;
}): { stops: Stop[]; seen: Record<number, SeenVite> } {
  const stops: Stop[] = [];
  const nextSeen: Record<number, SeenVite> = {};
  for (const { pid, ppid, command } of processes) {
    const orphan = ppid === 1 ? ORPHANS.find(([, matches]) => matches(command)) : null;
    if (orphan) {
      stops.push({ pid, reason: `orphaned ${orphan[0]}` });
      continue;
    }
    if (!isVite(command)) continue;
    const before = seen[pid]?.command === command ? seen[pid]!.activeAt : now;
    const activeAt = (clients[pid] ?? 1) > 0 ? now : before;
    if (now - activeAt >= VITE_IDLE_MS)
      stops.push({ pid, reason: 'Vite server with no client for two hours' });
    else nextSeen[pid] = { command, activeAt };
  }
  return { stops, seen: nextSeen };
}

function listProcesses(): ProcessEntry[] {
  return execFileSync('ps', ['-Ao', 'pid=,ppid=,command='], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: 60_000,
  })
    .split('\n')
    .flatMap((line) => {
      const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
      return match ? [{ pid: Number(match[1]), ppid: Number(match[2]), command: match[3]! }] : [];
    });
}

function countClients(pid: number): number {
  try {
    return execFileSync(
      'lsof',
      ['-nP', '-a', '-p', String(pid), '-iTCP', '-sTCP:ESTABLISHED', '-Fn'],
      { encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'ignore'] },
    )
      .split('\n')
      .filter((line) => line.startsWith('n')).length;
  } catch (error) {
    return (error as { status?: number }).status === 1 && !(error as { stdout?: string }).stdout
      ? 0
      : 1;
  }
}

function main() {
  const home = join(homedir(), '.local/state/botroom-dev-sweep');
  mkdirSync(home, { recursive: true });
  const statePath = join(home, 'state.json');
  let seen: Record<number, SeenVite> = {};
  try {
    seen = JSON.parse(readFileSync(statePath, 'utf8')) as Record<number, SeenVite>;
  } catch {}
  const processes = listProcesses();
  const clients = Object.fromEntries(
    processes.filter(({ command }) => isVite(command)).map(({ pid }) => [pid, countClients(pid)]),
  );
  const result = plan({ processes, clients, seen, now: Date.now() });
  for (const { pid, reason } of result.stops) {
    try {
      process.kill(pid, 'SIGTERM');
      appendFileSync(
        join(home, 'sweep.log'),
        `${new Date().toISOString()} stopped ${pid}: ${reason}\n`,
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    }
  }
  writeFileSync(`${statePath}.tmp`, JSON.stringify(result.seen));
  renameSync(`${statePath}.tmp`, statePath);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
