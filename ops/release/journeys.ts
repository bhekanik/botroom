export const MOVE_AFTER_MS = 10 * 60_000;

export type JourneysConfig = { targets?: unknown; target?: unknown } | false | undefined;

export interface ShardResult {
  state?: string;
  ok?: boolean;
  passed?: number;
  failed?: number;
  flaky?: number;
  skipped?: number;
  phonePassed?: number;
  seconds?: number;
  failing?: string[];
  flakyTests?: string[];
}

export interface PlanShard {
  shard: string | null;
  target: string;
  taken: boolean;
  lostSince: string | null;
  moves: number;
  result?: ShardResult;
}

export interface JourneysPlan {
  shards: PlanShard[];
}

export interface GateAnswer extends ShardResult {
  state: string;
  sha?: string;
  shard?: string | null;
  error?: string;
  reason?: string;
  load?: number;
  since?: string;
}

export interface JourneysMove {
  shard: string | null;
  from: string;
  to: string;
}

export type JourneysTotals = {
  passed: number;
  failed: number;
  flaky: number;
  skipped: number;
  phonePassed: number;
  seconds: number;
  machines: string[];
  flakyTests?: string[];
};

export interface JourneysLook {
  plan: JourneysPlan;
  moves: JourneysMove[];
  verdict: 'pass' | 'fail' | 'wait';
  totals: JourneysTotals;
  failing: string[];
  waitingOn: PlanShard[];
}

export function journeysTargets(journeys: JourneysConfig): string[] {
  if (!journeys) return [];
  const list: unknown[] =
    Array.isArray(journeys.targets) && journeys.targets.length
      ? journeys.targets
      : journeys.target
        ? [journeys.target]
        : [];
  return [...new Set(list.filter((target) => typeof target === 'string' && target) as string[])];
}

export function startPlan(targets: readonly string[]): JourneysPlan {
  const n = targets.length;
  return {
    shards: targets.map((target, i) => ({
      shard: n > 1 ? `${i + 1}/${n}` : null,
      target,
      taken: false,
      lostSince: null,
      moves: 0,
    })),
  };
}

const ANSWERED = new Set(['queued', 'running', 'done', 'unknown']);
const TOOK = new Set(['queued', 'running', 'done']);

function noPhoneProof(shards: readonly PlanShard[]): string {
  const silent = shards.filter((entry) => typeof entry.result?.phonePassed !== 'number');
  if (!silent.length) return 'no phone journey passed in any shard';
  const targets = [...new Set(silent.map((entry) => entry.target))].join(', ');
  return `no phone journey is proven to have passed: the runner on ${targets} reported no phone count, so it is older than this gate. After it has updated itself, run botroom-release retry`;
}

export function judge(
  plan: JourneysPlan,
  {
    answers,
    reachable,
    now,
  }: { answers: Map<string, GateAnswer>; reachable: readonly string[]; now: string },
): JourneysLook {
  const shards = plan.shards.map((entry) => ({ ...entry }));
  const moves: JourneysMove[] = [];
  const pending = (target: string) =>
    shards.filter((entry) => entry.target === target && !entry.result).length;
  for (const entry of shards) {
    if (entry.result) continue;
    const answer = answers.get(entry.shard ?? '');
    if (answer && TOOK.has(answer.state)) {
      entry.taken = true;
      entry.lostSince = null;
      if (answer.state === 'done') entry.result = answer;
      continue;
    }
    const silent = !answer || !ANSWERED.has(answer.state);
    if (!silent) continue;
    const declined = answer?.state === 'refused' || answer?.state === 'busy';
    if (!declined) entry.lostSince ??= now;
    const due =
      !entry.taken || declined || Date.parse(now) - Date.parse(entry.lostSince!) >= MOVE_AFTER_MS;
    if (!due) continue;
    const to = reachable
      .filter((target) => target !== entry.target)
      .sort((a, b) => pending(a) - pending(b) || reachable.indexOf(a) - reachable.indexOf(b))[0];
    if (!to) continue;
    moves.push({ shard: entry.shard, from: entry.target, to });
    Object.assign(entry, { target: to, taken: false, lostSince: null, moves: entry.moves + 1 });
  }
  const failed = shards.find(
    (entry) => entry.result && !(entry.result.ok === true && entry.result.failed === 0),
  );
  const done = shards.every((entry) => entry.result);
  const totals = shards.reduce(
    (sum, entry) => {
      for (const key of ['passed', 'failed', 'flaky', 'skipped', 'phonePassed'] as const)
        sum[key] += Number(entry.result?.[key] ?? 0);
      sum.seconds = Math.max(sum.seconds, Number(entry.result?.seconds ?? 0));
      return sum;
    },
    { passed: 0, failed: 0, flaky: 0, skipped: 0, phonePassed: 0, seconds: 0 },
  );
  const machines = shards.map((entry) => `${entry.shard ?? 'all'} on ${entry.target}`);
  let verdict: JourneysLook['verdict'] = 'wait';
  if (failed) verdict = 'fail';
  else if (done) verdict = totals.passed > 0 && totals.phonePassed > 0 ? 'pass' : 'fail';
  const failing = shards.flatMap((entry) => entry.result?.failing ?? []);
  if (!failed && done && !(totals.phonePassed > 0)) failing.push(noPhoneProof(shards));
  const flakyTests = shards.flatMap((entry) => entry.result?.flakyTests ?? []);
  return {
    plan: { shards },
    moves,
    verdict,
    totals: { ...totals, machines, ...(flakyTests.length ? { flakyTests } : {}) },
    failing,
    waitingOn: shards.filter((entry) => !entry.result),
  };
}
