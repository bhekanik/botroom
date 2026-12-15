import type { ReferenceTaskCounts, ReplayCaseRecord, ReplayRecord } from './run.ts';

const VERDICTS: readonly ReplayCaseRecord['verdict'][] = [
  'passed',
  'regressed',
  'needs-re-record',
  'not-recorded',
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const blocksRelease = (item: ReplayCaseRecord) =>
  !item.quarantined && (item.verdict === 'regressed' || item.verdict === 'needs-re-record');

function parseCase(item: unknown): ReplayCaseRecord | null {
  if (!isRecord(item) || typeof item.id !== 'string' || typeof item.quarantined !== 'boolean')
    return null;
  const verdict = VERDICTS.find((name) => name === item.verdict);
  if (!verdict) return null;
  if (item.reason === undefined) return { id: item.id, verdict, quarantined: item.quarantined };
  if (typeof item.reason !== 'string') return null;
  return { id: item.id, verdict, quarantined: item.quarantined, reason: item.reason };
}

function parseCounts(value: unknown): ReferenceTaskCounts | null {
  if (
    !isRecord(value) ||
    !isCount(value.cards) ||
    !isCount(value.messages) ||
    !(isCount(value.attentionMs) || value.attentionMs === null) ||
    typeof value.metTargets !== 'boolean'
  )
    return null;
  return {
    cards: value.cards,
    messages: value.messages,
    attentionMs: value.attentionMs,
    metTargets: value.metTargets,
  };
}

export function parseReplay(output: string): ReplayRecord {
  const line = output
    .split('\n')
    .reverse()
    .find((text) => text.startsWith('{"replay"'));
  if (!line) throw new Error('the replay script printed no result');
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    throw new Error('the replay script printed a result that is not JSON');
  }
  const wrong = () => new Error('the replay script printed a result in the wrong shape');
  const report = isRecord(parsed) ? parsed.replay : null;
  if (!isRecord(report) || !Array.isArray(report.cases) || !Array.isArray(report.blocking))
    throw wrong();
  const cases = report.cases.map(parseCase);
  if (!cases.length || cases.some((item) => item === null)) throw wrong();
  const record: ReplayRecord = { cases: [], blocking: [] };
  for (const item of cases) if (item) record.cases.push(item);
  record.blocking = record.cases.filter(blocksRelease).map(({ id }) => id);
  if (record.blocking.length !== report.blocking.length) throw wrong();
  if (report.referenceTask !== undefined) {
    const counts = parseCounts(report.referenceTask);
    if (!counts) throw wrong();
    record.referenceTask = counts;
  }
  return record;
}

export function replayFailure(record: ReplayRecord): string {
  const names = (verdict: ReplayCaseRecord['verdict']) =>
    record.cases.filter((item) => !item.quarantined && item.verdict === verdict).map((c) => c.id);
  const regressed = names('regressed');
  const stale = names('needs-re-record');
  return [
    regressed.length
      ? `recorded conversations that now end differently: ${regressed.join(', ')}`
      : '',
    stale.length
      ? `recordings that no longer match the candidate: ${stale.join(', ')} (re-record with npm run evals:record -- ${stale.join(' ')})`
      : '',
  ]
    .filter(Boolean)
    .join('; ');
}

type TotalName = 'tests' | 'pass' | 'fail' | 'cancelled' | 'skipped' | 'todo' | 'duration_ms';

export type Totals = Partial<Record<TotalName, number>> & { complete: boolean; ok: boolean };

export function parseTotals(output: string): Totals {
  const totals: Partial<Record<TotalName, number>> = {};
  for (const name of [
    'tests',
    'pass',
    'fail',
    'cancelled',
    'skipped',
    'todo',
    'duration_ms',
  ] as const) {
    const match = output.match(new RegExp(`^ℹ ${name} ([0-9.]+)$`, 'm'));
    if (match) totals[name] = Number(match[1]);
  }
  const complete = ['tests', 'pass', 'fail', 'cancelled'].every((key) => key in totals);
  return {
    ...totals,
    complete,
    ok:
      complete &&
      totals.fail === 0 &&
      totals.cancelled === 0 &&
      (totals.tests ?? 0) > 0 &&
      (totals.pass ?? 0) > 0,
  };
}

export function sumTotals(parts: Totals[]): Totals {
  const sum: Record<TotalName, number> = {
    tests: 0,
    pass: 0,
    fail: 0,
    cancelled: 0,
    skipped: 0,
    todo: 0,
    duration_ms: 0,
  };
  for (const part of parts)
    for (const key of Object.keys(sum) as TotalName[]) sum[key] += part[key] ?? 0;
  sum.duration_ms = Math.max(0, ...parts.map((part) => part.duration_ms ?? 0));
  const complete = parts.length > 0 && parts.every((part) => part.complete);
  return { ...sum, complete, ok: complete && parts.every((part) => part.ok) };
}

export interface HealthInput {
  active: string;
  restartsBefore: number | undefined;
  restartsAfter: number;
  journal: string;
  workersBefore: string[];
  workersAfter: string[];
  workersSinceSwitch?: string[];
}

export function judgeHealth({
  active,
  restartsBefore,
  restartsAfter,
  journal,
  workersBefore,
  workersAfter,
  workersSinceSwitch = [],
}: HealthInput): string[] {
  const problems: string[] = [];
  if (active !== 'active') problems.push(`service is ${active}`);
  if (restartsAfter !== restartsBefore)
    problems.push(`service restarted ${restartsAfter - restartsBefore!} times`);
  const bad = journal
    .split('\n')
    .filter((line) =>
      /^(?:[A-Za-z]*Error:|Unhandled rejection:|Uncaught exception:|Protocol refusal:)/i.test(
        line.trimStart(),
      ),
    );
  if (bad.length)
    problems.push(`${bad.length} error-like journal lines, first: ${bad[0]!.slice(0, 160)}`);
  const quiet = workersBefore.filter((name) => !workersAfter.includes(name));
  const neverBack = quiet.filter((name) => !workersSinceSwitch.includes(name));
  if (neverBack.length) problems.push(`workers no longer checking in: ${neverBack.join(', ')}`);
  else if (quiet.length && quiet.length === workersBefore.length)
    problems.push(`every worker went quiet after checking in: ${quiet.join(', ')}`);
  return problems;
}
