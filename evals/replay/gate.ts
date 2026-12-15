import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CASES } from './cases.ts';
import { ReplayMismatch, recordCommand } from './cassette.ts';
import { meetsTargets } from './reference-task.ts';
import { replayCase } from './replay.ts';
import type { ReplayCase } from './cases.ts';
import type { Cassette } from './cassette.ts';
import type { ReferenceTaskCounts } from './reference-task.ts';

export type Verdict = 'passed' | 'regressed' | 'needs-re-record' | 'not-recorded';
export type CaseResult = {
  id: string;
  verdict: Verdict;
  quarantined: boolean;
  reason?: string;
};
export type ReplayReport = {
  cases: CaseResult[];
  blocking: CaseResult[];
  referenceTask?: ReferenceTaskCounts & { metTargets: boolean };
};
export type Quarantine = Record<string, { reason: string; since: string }>;

const HERE = dirname(fileURLToPath(import.meta.url));
export const CASSETTES = join(HERE, '..', 'cassettes');
const QUARANTINE_FILE = join(HERE, 'quarantine.json');
const REFERENCE_TASK_CASE = 'AU-36';

export function loadQuarantine(
  file = QUARANTINE_FILE,
  known: readonly string[] = CASES.map((definition) => definition.id),
): Quarantine {
  const quarantine = JSON.parse(readFileSync(file, 'utf8')) as Quarantine;
  for (const [id, entry] of Object.entries(quarantine))
    if (!known.includes(id))
      throw new Error(`${id} is quarantined but is not a replay case; a case is never deleted.`);
    else if (!entry?.reason?.trim() || !entry.since?.trim())
      throw new Error(`${id} is quarantined without a reason and a date.`);
  return quarantine;
}

export function loadCassette(id: string, directory = CASSETTES): Cassette | null {
  const file = join(directory, `${id}.json`);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Cassette;
  } catch {
    throw new ReplayMismatch(id, 'the cassette is not readable JSON.');
  }
}

const messageOf = (error: unknown) => (error as Error | undefined)?.message ?? String(error);

export async function judgeCase(
  definition: ReplayCase,
  cassette: Cassette | null,
): Promise<Omit<CaseResult, 'quarantined'> & { counts?: ReferenceTaskCounts }> {
  const { id } = definition;
  if (!cassette)
    return { id, verdict: 'not-recorded', reason: `record it with: ${recordCommand(id)}` };
  let replayed: Awaited<ReturnType<typeof replayCase>>;
  try {
    replayed = await replayCase(definition, cassette);
  } catch (error) {
    return {
      id,
      verdict: error instanceof ReplayMismatch ? 'needs-re-record' : 'regressed',
      reason: messageOf(error),
    };
  }
  const { observation, failures, attempts } = replayed;
  if (failures.length)
    return { id, verdict: 'needs-re-record', reason: failures.map(messageOf).join(' ') };
  if (attempts.length)
    return { id, verdict: 'regressed', reason: 'the replay reached for the network' };
  try {
    definition.check(observation, assert);
  } catch (error) {
    return { id, verdict: 'regressed', reason: `now ends differently: ${messageOf(error)}` };
  }
  return { id, verdict: 'passed', counts: observation.counts ?? undefined };
}

export const blocks = (result: CaseResult) =>
  !result.quarantined && (result.verdict === 'regressed' || result.verdict === 'needs-re-record');

export async function replayAll({
  cases = CASES,
  cassette = (id: string) => loadCassette(id),
  quarantine = loadQuarantine(),
}: {
  cases?: readonly ReplayCase[];
  cassette?: (id: string) => Cassette | null;
  quarantine?: Quarantine;
} = {}): Promise<ReplayReport> {
  const results: CaseResult[] = [];
  let referenceTask: ReplayReport['referenceTask'];
  for (const definition of cases) {
    const quarantined = definition.id in quarantine;
    let loaded: Cassette | null;
    try {
      loaded = cassette(definition.id);
    } catch (error) {
      results.push({
        id: definition.id,
        verdict: 'needs-re-record',
        quarantined,
        reason: messageOf(error),
      });
      continue;
    }
    const { counts, ...judged } = await judgeCase(definition, loaded);
    results.push({ ...judged, quarantined });
    if (definition.id === REFERENCE_TASK_CASE && counts)
      referenceTask = { ...counts, metTargets: meetsTargets(counts) };
  }
  return { cases: results, blocking: results.filter(blocks), referenceTask };
}

export function describe(result: CaseResult) {
  if (result.verdict === 'passed') return `${result.id} passed`;
  const label =
    result.verdict === 'needs-re-record'
      ? 'needs re-record'
      : result.verdict === 'not-recorded'
        ? 'has no recording'
        : 'regressed';
  return `${result.id} ${label}${result.quarantined ? ' (quarantined, not blocking)' : ''}: ${result.reason ?? ''}`.trim();
}
