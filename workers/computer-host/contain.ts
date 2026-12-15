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
import { imageCarriesContainment } from '../computer-contain.ts';
import { fail } from './errors.ts';
import { CONTAINER_ID } from './labels.ts';
import type { ComputerHost } from '../computer-host.ts';
import type { BaselineEntry, BrowserRestarts, IdArgs, PodmanContainer } from './records.ts';

const BASELINE_LINES = 4000;
const BASELINE_LINE = /^\d{1,10} \d{1,20}$/;
const CONTAINED = /^contained killed=(\d+) reloaded=(\d+)$/m;
const RESTART_WINDOW = 5;
const BASELINE_FRESH_MS = 10 * 60_000;
const REFUSALS: Record<number, string> = {
  2: 'containment_baseline_missing',
  3: 'containment_survivors',
  4: 'containment_reload_failed',
};

const startedAt = (container: PodmanContainer | null | undefined): string =>
  typeof container?.State?.StartedAt === 'string' ? container.State.StartedAt : '';

function usable(text: unknown): text is string {
  if (typeof text !== 'string') return false;
  const lines = text.split('\n').filter(Boolean);
  return (
    lines.length >= 3 && lines.length <= BASELINE_LINES && lines.every((l) => BASELINE_LINE.test(l))
  );
}

export function loadBaselines(host: ComputerHost): Record<string, BaselineEntry> {
  if (!existsSync(host.baselinePath)) return {};
  if (lstatSync(host.baselinePath).isSymbolicLink())
    throw new Error('Computer baseline file cannot be a symlink');
  const value = JSON.parse(readFileSync(host.baselinePath, 'utf8')) as Record<
    string,
    BaselineEntry
  > | null;
  const result: Record<string, BaselineEntry> = {};
  for (const [id, entry] of Object.entries(value ?? {}))
    if (CONTAINER_ID.test(id) && typeof entry?.startedAt === 'string' && usable(entry.lines))
      result[id] = { startedAt: entry.startedAt, lines: entry.lines };
  return result;
}

export function saveBaselines(host: ComputerHost): void {
  const temporary = `${host.baselinePath}.${process.pid}.tmp`;
  const fd = openSync(temporary, 'w', 0o600);
  try {
    writeFileSync(fd, JSON.stringify(host.baselines));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temporary, host.baselinePath);
}

export function forgetBaseline(host: ComputerHost, id: string): void {
  if (!Object.hasOwn(host.baselines, id)) return;
  delete host.baselines[id];
  host.saveBaselines();
}

export async function recordBaseline(
  host: ComputerHost,
  id: string,
  container: PodmanContainer | null,
  deadline: number,
): Promise<void> {
  const started = startedAt(container);
  const began = Date.parse(started);
  if (!started || host.baselines[id]?.startedAt === started) return;
  if (!(host.now() - began < BASELINE_FRESH_MS)) return;
  const result = await host
    .run(['exec', id, '/usr/local/bin/botroom-contain', 'record'], {
      deadline,
      limitMs: 10_000,
      maxBytes: 256 * 1024,
    })
    .catch(() => null);
  const lines =
    result && !result.timedOut && result.code === 0 ? result.stdout.toString('utf8') : null;
  if (!usable(lines)) return;
  host.baselines[id] = { startedAt: started, lines };
  host.saveBaselines();
}

export async function contain(
  host: ComputerHost,
  args: IdArgs,
  workspace: string,
  deadline: number,
) {
  const container = await host.owned(args.id, workspace, deadline);
  if (!container) throw fail('computer_not_found', true);
  if (container.State?.Status !== 'running') throw fail('computer_not_running', true);
  if (!(await imageCarriesContainment(host, container.Image, deadline)))
    throw fail('contain_update_required', true);
  const id = args.id as string;
  const baseline = host.baselines[id];
  if (!baseline || baseline.startedAt !== startedAt(container))
    throw fail('containment_baseline_missing', true);
  const result = await host.run(
    ['exec', '--interactive', id, '/usr/local/bin/botroom-contain', 'run'],
    {
      deadline,
      limitMs: 25_000,
      maxBytes: 8192,
      input: baseline.lines,
    },
  );
  const done =
    result.timedOut || result.code !== 0 ? null : CONTAINED.exec(result.stdout.toString('utf8'));
  if (!done) {
    const code =
      typeof result.code === 'number'
        ? (REFUSALS[result.code] ?? 'containment_failed')
        : 'containment_failed';
    throw fail(result.timedOut ? 'containment_failed' : code);
  }
  host.forgetViewer(id);
  return { contained: true, killed: Number(done[1]), reloaded: Number(done[2]) };
}

export async function browserRestarts(
  host: ComputerHost,
  id: string,
  deadline: number,
): Promise<BrowserRestarts | null> {
  const result = await host
    .run(['exec', id, '/usr/local/bin/botroom-restarts'], {
      deadline,
      limitMs: 5000,
      maxBytes: 4096,
    })
    .catch(() => null);
  if (!result || result.timedOut || result.code !== 0) return null;
  const [clock, ...times] = result.stdout.toString('utf8').split('\n').filter(Boolean).map(Number);
  if (!Number.isSafeInteger(clock) || times.some((time) => !Number.isSafeInteger(time)))
    return null;
  const count = times.length;
  const seen = host.restartsSeen.get(id);
  host.restartsSeen.set(id, count);
  if (seen === undefined || count <= seen) return null;
  const fresh = times.slice(-Math.min(count - seen, RESTART_WINDOW));
  return {
    count: fresh.length,
    agoMs: fresh.map((time) => Math.max(0, (clock! - time) * 1000)),
  };
}
