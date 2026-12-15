import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { cpus, homedir, loadavg } from 'node:os';
import { join } from 'node:path';

export type Unit = { sha: string; shard: string | null };
export type Answer = {
  sha: string;
  shard?: string;
  state: string;
  since?: string;
  reason?: string;
  load?: number;
  ok?: boolean;
  [key: string]: unknown;
};
type Running = { sha: string; shard?: string; since: string; pid: number };
export type Journeys = {
  passed: number;
  failed: number;
  flaky: number;
  skipped: number;
  shards: number;
  failing: string[];
  flakyTests: string[];
  ok: boolean;
};

export const STATE =
  process.env.BOTROOM_JOURNEYS_STATE || join(homedir(), '.local', 'state', 'botroom-journeys');
export const isSha = (value: string | null | undefined): value is string =>
  /^[0-9a-f]{40}$/.test(value ?? '');
export const MAX_SHARDS = 8;

export function parseShard(value: string | null | undefined): string | null {
  const match = /^([1-9])\/([1-9])$/.exec(value ?? '');
  if (!match) return null;
  const [k, n] = [Number(match[1]), Number(match[2])];
  return k <= n && n <= MAX_SHARDS ? `${k}/${n}` : null;
}

export const unitKey = (sha: string, shard: string | null = null) =>
  shard ? `${sha}.${shard.replace('/', '-')}` : sha;

export function parseUnitKey(name: string): Unit | null {
  const [sha, part, extra] = name.split('.');
  if (!isSha(sha) || extra !== undefined) return null;
  if (part === undefined) return { sha, shard: null };
  const shard = parseShard(part.replace('-', '/'));
  return shard ? { sha, shard } : null;
}

const sameUnit = (a: Running | null, sha: string, shard: string | null) =>
  a?.sha === sha && (a.shard ?? null) === (shard ?? null);

function observeUnit(
  { result, running, queued }: { result: Answer | null; running: Running | null; queued: boolean },
  { sha, shard = null }: { sha: string; shard?: string | null },
  { fresh = false }: { fresh?: boolean } = {},
) {
  if (result && !(fresh && !result.ok)) return 'done';
  if (sameUnit(running, sha, shard)) return 'running';
  return queued ? 'queued' : 'unknown';
}

export const UNIT_TRANSITIONS = Object.freeze({
  enqueue: Object.freeze({ from: 'unknown', to: 'queued' }),
  retry: Object.freeze({ from: 'done', to: 'queued' }),
  drop: Object.freeze({ from: 'queued', to: 'unknown' }),
  take: Object.freeze({ from: 'queued', to: 'running' }),
  begin: Object.freeze({ from: 'unknown', to: 'running' }),
  finish: Object.freeze({ from: 'running', to: 'done' }),
  recover: Object.freeze({ from: 'running', to: 'queued' }),
});

export function paths(state: string = STATE) {
  const p = {
    state,
    queue: join(state, 'queue'),
    results: join(state, 'results'),
    logs: join(state, 'logs'),
    work: join(state, 'work'),
    running: join(state, 'running.json'),
    repo: join(state, 'repo.git'),
    other: join(state, 'other-work'),
    traces: join(state, 'traces'),
  };
  for (const dir of [p.queue, p.results, p.logs, p.work, p.other, p.traces])
    mkdirSync(dir, { recursive: true });
  return p;
}

export function writeAtomic(path: string, text: string): void {
  writeFileSync(`${path}.tmp`, text);
  renameSync(`${path}.tmp`, path);
}

export function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};

export const OTHER_WORK_FRESH_MS = 2 * 60_000;

export function otherWork(state: string = STATE): { pid: number; since: number }[] {
  const p = paths(state);
  const live: { pid: number; since: number }[] = [];
  for (const name of readdirSync(p.other)) {
    const pid = Number(name),
      file = join(p.other, name);
    let since: number | null = null;
    try {
      since = statSync(file).mtimeMs;
    } catch {
      since = null;
    }
    if (Number.isInteger(pid) && pid > 0 && since !== null && alive(pid)) live.push({ pid, since });
    else rmSync(file, { force: true });
  }
  return live;
}

export function journeysActive(state: string = STATE): boolean {
  const p = paths(state);
  return (
    !!(readJson(p.running) as Running | null)?.sha ||
    readdirSync(p.queue).some((name) => parseUnitKey(name))
  );
}

export const loadPerCpu = (): number => loadavg()[0]! / Math.max(1, cpus().length);

export function answer(
  sha: string,
  {
    shard = null,
    enqueue = true,
    fresh = false,
    maxLoad = Infinity,
    load = loadPerCpu,
    state = STATE,
    now = () => new Date().toISOString(),
    clock = Date.now,
  }: {
    shard?: string | null;
    enqueue?: boolean;
    fresh?: boolean;
    maxLoad?: number;
    load?: () => number;
    state?: string;
    now?: () => string;
    clock?: () => number;
  } = {},
): Answer {
  const p = paths(state);
  const key = unitKey(sha, shard);
  const unit = shard ? { sha, shard } : { sha };
  const found = readJson(join(p.results, `${key}.json`)) as Answer | null;
  const retrying =
    Boolean(found) && fresh && (!found!.ok || typeof found!.phonePassed !== 'number');
  if (retrying) rmSync(join(p.results, `${key}.json`), { force: true });
  const running = readJson(p.running) as Running | null;
  const seen = observeUnit(
    { result: retrying ? null : found, running, queued: existsSync(join(p.queue, key)) },
    unit,
    { fresh },
  );
  if (seen === 'done') return found!;
  if (seen === 'running') return { ...unit, state: 'running', since: running!.since };
  if (seen === 'queued') return { ...unit, state: 'queued' };
  if (!enqueue) return { ...unit, state: 'unknown' };
  if (otherWork(state).some((job) => clock() - job.since < OTHER_WORK_FRESH_MS))
    return { ...unit, state: 'busy', reason: 'other work' };
  const busy = load();
  if (busy > maxLoad) return { ...unit, state: 'busy', load: Math.round(busy * 100) / 100 };
  writeAtomic(join(p.queue, key), `${now()}\n`);
  return { ...unit, state: 'queued' };
}

export function takeNext(
  state: string = STATE,
  { now, pid }: { now?: () => string; pid?: number } = {},
): Unit | null {
  const p = paths(state);
  const queued = (
    readdirSync(p.queue)
      .map((name) => ({ name, unit: parseUnitKey(name) }))
      .filter((entry) => entry.unit) as { name: string; unit: Unit }[]
  )
    .map((entry) => ({ ...entry, at: statSync(join(p.queue, entry.name)).mtimeMs }))
    .sort((a, b) => b.at - a.at || a.name.localeCompare(b.name));
  const next = queued[0];
  if (!next) return null;
  beginUnit(next.unit, { state, now, pid });
  for (const entry of queued)
    if (entry === next || entry.unit.sha !== next.unit.sha)
      rmSync(join(p.queue, entry.name), { force: true });
  return next.unit;
}

export function beginUnit(
  { sha, shard = null }: { sha: string; shard?: string | null },
  {
    state = STATE,
    now = () => new Date().toISOString(),
    pid = process.pid,
  }: { state?: string; now?: (() => string) | undefined; pid?: number | undefined } = {},
): void {
  const record: { sha: string; shard?: string; since?: string; pid?: number } = { sha };
  if (shard) record.shard = shard;
  Object.assign(record, { since: now(), pid });
  writeAtomic(paths(state).running, JSON.stringify(record));
}

export function finishUnit(
  { sha, shard = null }: { sha: string; shard?: string | null },
  result: Answer,
  state: string = STATE,
): void {
  const p = paths(state);
  writeAtomic(join(p.results, `${unitKey(sha, shard)}.json`), `${JSON.stringify(result)}\n`);
  rmSync(p.running, { force: true });
}

export function recoverInterrupted(state: string = STATE): Unit | null {
  const p = paths(state);
  const interrupted = readJson(p.running) as Running | null;
  let queuedAgain: Unit | null = null;
  if (interrupted?.sha) {
    const key = unitKey(interrupted.sha, interrupted.shard ?? null);
    if (!existsSync(join(p.results, `${key}.json`)) && !existsSync(join(p.queue, key))) {
      writeAtomic(join(p.queue, key), `${interrupted.since}\n`);
      queuedAgain = { sha: interrupted.sha, shard: interrupted.shard ?? null };
    }
  }
  rmSync(p.running, { force: true });
  return queuedAgain;
}

export function parseJourneys(output: string, exitCode: number | null): Journeys {
  const totals = { passed: 0, failed: 0, flaky: 0, skipped: 0, shards: 0 };
  const failing: string[] = [],
    flakyTests: string[] = [];
  let inFailed = false,
    inFlaky = false;
  for (const line of output.split('\n')) {
    const total = /^\s+(\d+) (passed|failed|flaky|skipped|did not run|interrupted)\b/.exec(line);
    if (total) {
      const [, count, kind] = total;
      if (kind === 'passed') totals.shards++;
      const key = (kind === 'did not run' || kind === 'interrupted' ? 'failed' : kind) as
        | 'passed'
        | 'failed'
        | 'flaky'
        | 'skipped';
      totals[key] += Number(count);
      inFailed = kind === 'failed';
      inFlaky = kind === 'flaky';
      continue;
    }
    if ((inFailed || inFlaky) && /^\s+\[[^\]]+\] › /.test(line))
      (inFailed ? failing : flakyTests).push(line.trim().slice(0, 300));
    else if ((inFailed || inFlaky) && line.trim() === '') inFailed = inFlaky = false;
  }
  return {
    ...totals,
    failing,
    flakyTests,
    ok: exitCode === 0 && totals.failed === 0 && totals.passed > 0,
  };
}

export function withPhoneProof(journeys: Journeys, phonePassed: number, shard: string | null) {
  const unproven = !shard && journeys.ok && phonePassed === 0;
  return {
    ...journeys,
    phonePassed,
    ok: journeys.ok && !unproven,
    failing: unproven
      ? [...journeys.failing, 'no phone journey passed in this full run']
      : journeys.failing,
  };
}

export const CONTAINMENT_TEST = 'test/computers/computer-image-contain.test.ts';

export function containmentFailure(output: string, exitCode: number | null): string | null {
  const count = (kind: string) =>
    Number(new RegExp(`^\\S+ ${kind} (\\d+)$`, 'm').exec(output)?.[1] ?? Number.NaN);
  if (exitCode !== 0 || count('fail') !== 0 || count('cancelled') !== 0)
    return `containment tests failed (exit ${exitCode})`;
  if (!(count('pass') > 0) || count('skipped') !== 0)
    return 'containment tests did not all run on this machine';
  return null;
}

export function runTmp(name: string, home: string): string {
  return `${home}/.cache/bj-tmp/${name}`;
}
