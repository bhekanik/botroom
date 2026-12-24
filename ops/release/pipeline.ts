import { shipsInRelease } from './manifest.ts';
import { DISK, gb, judgeDisk } from './retention.ts';
import type {
  ConversationRecord,
  Host,
  NotExecuted,
  ReferenceTaskCounts,
  RehearsalDetail,
  ReplayRecord,
  Run,
  RunEvent,
  RunState,
  StepDetail,
  StepName,
  TickResult,
} from './run.ts';

export { BACKUPS, DISK, backupsToRemove, judgeDisk } from './retention.ts';
export { judgeHealth, parseReplay, parseTotals, replayFailure, sumTotals } from './verdicts.ts';
export type { HealthInput, Totals } from './verdicts.ts';

export const STEPS: StepName[] = [
  'source',
  'e2e-start',
  'checks',
  'stage',
  'replay',
  'suite',
  'rehearsal',
  'e2e',
  'activate',
  'smoke',
  'health',
  'conversation',
  'record',
];

export const VERIFY_STEPS: StepName[] = ['source', 'checks', 'stage', 'suite', 'record'];

export const NOT_EXECUTED = 'NOT EXECUTED';

export const CONVERSATION_STEP = 'conversation';

export const stepsFor = (run: Run): StepName[] => (run.scope === 'verify' ? VERIFY_STEPS : STEPS);

export function scopeFor(paths: string[] | null): 'verify' | 'release' {
  if (!Array.isArray(paths)) return 'release';
  return paths.every((path) => path.startsWith('docs/') || !shipsInRelease(path))
    ? 'verify'
    : 'release';
}

export const FINAL = new Set<RunState>([
  'live',
  'verified',
  'held',
  'failed',
  'rolled-back',
  'unhealthy',
  'superseded',
  'cancelled',
]);

export const RUN_EVENTS = Object.freeze({
  begin: Object.freeze({ from: 'unfinished', to: 'running' }),
  approve: Object.freeze({ from: Object.freeze(['held']), to: 'running' }),
  stopBefore: Object.freeze({ from: Object.freeze(['running']), to: 'waiting' }),
  wait: Object.freeze({ from: Object.freeze(['running']), to: 'waiting' }),
  hold: Object.freeze({ from: Object.freeze(['running']), to: 'held' }),
  fail: Object.freeze({ from: Object.freeze(['running']), to: 'failed' }),
  rollBack: Object.freeze({ from: Object.freeze(['running']), to: 'rolled-back' }),
  healthFail: Object.freeze({ from: Object.freeze(['running']), to: 'unhealthy' }),
  goLive: Object.freeze({ from: Object.freeze(['running']), to: 'live' }),
  verify: Object.freeze({ from: Object.freeze(['running']), to: 'verified' }),
  supersede: Object.freeze({ from: Object.freeze(['held']), to: 'superseded' }),
  cancel: Object.freeze({ from: Object.freeze(['running', 'waiting', 'held']), to: 'cancelled' }),
});

export function applyRunEvent(
  run: Run,
  event: RunEvent,
  patch: Partial<Run> = {},
): { state: RunState; refused?: undefined } | { refused: string; state?: undefined } {
  const rule = RUN_EVENTS[event];
  const from = run.state ?? null;
  if (
    !(rule.from === 'unfinished'
      ? from === null || !FINAL.has(from)
      : (rule.from as readonly (RunState | null)[]).includes(from))
  )
    return { refused: `${event} is not allowed while the run is ${from ?? 'new'}` };
  Object.assign(run, patch, { state: rule.to });
  return { state: rule.to };
}

export const activationBoundary = (run: Run): 'before' | 'started' | 'switched' =>
  run.steps?.activate?.done ? 'switched' : run.steps?.activate?.started ? 'started' : 'before';

export const stepProgress = (run: Run, step: StepName): 'done' | 'started' | 'pending' =>
  run.steps?.[step]?.done ? 'done' : run.steps?.[step] ? 'started' : 'pending';

export const nextStep = (run: Run): StepName | undefined =>
  stepsFor(run).find((step) => stepProgress(run, step) !== 'done');

const recoverActivation = (run: Run, live: string | null) => {
  if (activationBoundary(run) === 'started' && live === run.sha)
    run.steps.activate = { ...run.steps.activate, done: true, recovered: true };
};

const refusedResult = (
  host: Host,
  run: Run,
  { refused }: { refused: string },
  step?: StepName,
): TickResult => {
  host.log(run.sha, `refused: ${refused}`);
  const result: TickResult = { state: run.state, sha: run.sha, message: refused };
  if (step) result.step = step;
  return result;
};

const short = (sha: string) => sha.slice(0, 12);
const FETCH_ALERT_MS = 15 * 60_000;

export type FailureDetail = StepDetail & { switched?: boolean };

export class StepFailed extends Error {
  declare step: StepName;
  declare detail: FailureDetail;
  constructor(step: StepName, message: string, detail: FailureDetail = {}) {
    super(message);
    this.step = step;
    this.detail = detail;
  }
}
export class StepHeld extends Error {
  declare step: StepName;
  declare detail: FailureDetail;
  constructor(step: StepName, message: string, detail: FailureDetail = {}) {
    super(message);
    this.step = step;
    this.detail = detail;
  }
}
export class StepWaiting extends Error {
  declare step: StepName;
  declare limitMs: number;
  constructor(step: StepName, message: string, { limitMs = 0 }: { limitMs?: number } = {}) {
    super(message);
    this.step = step;
    this.limitMs = limitMs;
  }
}

export async function tick(
  host: Host,
  {
    ignorePause = false,
    stopBefore = null,
  }: { ignorePause?: boolean; stopBefore?: string | null } = {},
): Promise<TickResult> {
  if (!ignorePause && (await host.paused())) return { state: 'paused' };
  const unlock = await host.lock();
  if (!unlock) return { state: 'busy' };
  try {
    const head = await fetchHead(host);
    let current = await host.currentRun();
    if (current && !cancelRefusal(current) && (await host.cancelRequested(current.sha)))
      await markCancelled(host, current);
    const sha =
      current && current.sha !== head && (await unfinished(host, current)) ? current.sha : head;
    if (current && current.sha !== sha && current.state === 'held')
      await supersede(host, current, sha);
    let run = await host.loadRun(sha);
    await sweep(host, sha, run);
    const live = await host.liveCommit();
    if (!run && live === sha) return { state: 'up-to-date', sha };
    if (run && FINAL.has(run.state)) {
      const approvedHold =
        run.state === 'held' &&
        run.heldAt === 'rehearsal' &&
        (await host.approved(sha, rehearsalId(run)));
      const resumed: Run | null = approvedHold ? { ...run } : null;
      const approval = {
        approved: true,
        steps: {
          ...run.steps,
          rehearsal: { ...run.steps.rehearsal!, approvedBy: 'botroom-release approve' },
        },
      };
      if (!resumed || applyRunEvent(resumed, 'approve', approval).refused)
        return { state: run.state, sha, step: run.failedStep ?? run.heldAt, message: run.message };
      run = resumed;
    }
    run ??= {
      sha,
      state: 'running',
      startedAt: host.now(),
      scope: scopeFor(live ? await host.changedPaths(live, sha) : null),
      steps: {},
    };
    recoverActivation(run, live);
    const began = applyRunEvent(run, 'begin', { message: undefined });
    if (began.refused) return refusedResult(host, run, began);
    await host.saveRun(run);
    return await advance(host, run, stopBefore);
  } finally {
    await unlock();
  }
}

async function fetchHead(host: Host): Promise<string> {
  let head: string;
  try {
    head = await host.fetchMain();
  } catch (error) {
    await reportFetchOutage(host, (error as Error | undefined)?.message ?? String(error));
    throw error;
  }
  await host.saveFetchOutage(null);
  return head;
}

async function reportFetchOutage(host: Host, message: string) {
  const live = await host.liveCommit();
  if (!live) return;
  try {
    const before = await host.fetchOutage();
    const outage = { since: before?.since ?? host.now(), toldAt: before?.toldAt ?? null, message };
    await host.saveFetchOutage(outage);
    const lasted = Date.parse(host.now()) - Date.parse(outage.since);
    if (outage.toldAt || !(lasted >= FETCH_ALERT_MS)) return;
    if ((await host.notify('fetch-failed', live)) > 0)
      await host.saveFetchOutage({ ...outage, toldAt: host.now() });
  } catch (error) {
    host.log(live, `fetch alert failed: ${(error as Error | undefined)?.message ?? error}`);
  }
}

async function sweep(host: Host, sha: string, run: Run | null) {
  try {
    const removed = await host.sweep(sha, run?.steps?.stage?.id ?? null);
    if (removed.length)
      host.log(sha, `swept ${removed.length} leftovers of ended runs: ${removed.join(' ')}`);
  } catch (error) {
    host.log(sha, `sweep failed: ${(error as Error | undefined)?.message ?? error}`);
  }
}

async function supersede(host: Host, run: Run, by: string) {
  host.log(run.sha, `superseded by ${by} while held at ${run.heldAt}`);
  const moved = applyRunEvent(run, 'supersede', {
    supersededBy: by,
    heldMessage: run.message,
    message: `superseded by ${short(by)} before anyone approved it`,
    finishedAt: host.now(),
  });
  if (moved.refused) return void refusedResult(host, run, moved);
  await host.saveRun(run);
}

function cancelRefusal(run: Run | null, sha: string | undefined = run?.sha): string | null {
  if (!run) return `No run for ${short(sha!)}.`;
  if (['live', 'rolled-back', 'unhealthy'].includes(run.state))
    return `${short(run.sha)} is ${run.state}: it has switched, so it cannot be cancelled. Fix forward on main.`;
  if (['verified', 'failed', 'superseded', 'cancelled'].includes(run.state))
    return `${short(run.sha)} already ended: ${run.state}.`;
  if (activationBoundary(run) !== 'before')
    return `${short(run.sha)} has started to switch, so it cannot be cancelled. Read botroom-release status.`;
  if (!RUN_EVENTS.cancel.from.includes(run.state))
    return `${short(run.sha)} is ${run.state}, so it cannot be cancelled.`;
  return null;
}

async function markCancelled(
  host: Host,
  run: Run,
  { current = true }: { current?: boolean } = {},
): Promise<string | null> {
  const next = nextStep(run);
  const moved = applyRunEvent(run, 'cancel', {
    message: `cancelled by a person before ${next}`,
    finishedAt: host.now(),
  });
  if (moved.refused) {
    host.log(run.sha, `refused: ${moved.refused}`);
    return moved.refused;
  }
  host.log(run.sha, `cancelled by a person before ${next}`);
  await host.saveRun(run, { current });
  return null;
}

export async function cancel(
  host: Host,
  sha: string,
): Promise<
  { state: string; sha: string; refused?: undefined } | { refused: string; state?: undefined }
> {
  const unlock = await host.lock();
  try {
    const run = await host.loadRun(sha);
    const refused = cancelRefusal(run, sha);
    if (refused) return { refused };
    if (!unlock) {
      await host.requestCancel(sha);
      return { state: 'requested', sha };
    }
    const current = await host.currentRun();
    const refusal = await markCancelled(host, run!, { current: !current || current.sha === sha });
    return refusal ? { refused: refusal } : { state: 'cancelled', sha };
  } finally {
    if (unlock) await unlock();
  }
}

export function approvalProblem(run: Run | null, current: Run | null): string | null {
  if (!run) return 'Only a release the rehearsal held can be approved.';
  if (run.state === 'cancelled')
    return `${short(run.sha)} was cancelled. Run botroom-release retry ${run.sha} to start it again while it is the head of main.`;
  const overtaken =
    run.state === 'superseded' || (run.state === 'held' && current && current.sha !== run.sha);
  if (overtaken) {
    const target = current && current.sha !== run.sha ? current : null;
    if (target?.state === 'held' && target.heldAt === 'rehearsal')
      return `${short(run.sha)} was superseded by a newer commit before anyone approved it. Read the newer run's reason with botroom-release status, then approve it instead: botroom-release approve ${target.sha}`;
    if (target)
      return `${short(run.sha)} was superseded. The current run, ${short(target.sha)}, is ${target.state}; nothing to approve.`;
    return `${short(run.sha)} was superseded by ${short(run.supersededBy!)}; nothing to approve.`;
  }
  if (run.state !== 'held' || run.heldAt !== 'rehearsal')
    return 'Only a release the rehearsal held can be approved.';
  return null;
}

export function statusLines(run: Run, runs: Run[] = []): string[] {
  const lines = [`${short(run.sha)} ${run.state}${run.message ? `: ${run.message}` : ''}`];
  if (run.state === 'superseded')
    lines.push(`  approve ${run.supersededBy} instead, if it is held`);
  for (const [step, detail] of Object.entries(run.steps) as [
    string,
    { done?: boolean; at?: string },
  ][])
    lines.push(`  ${detail.done ? 'done' : 'started'} ${step}${detail.at ? ` ${detail.at}` : ''}`);
  const journey = run.steps[CONVERSATION_STEP]?.done ? conversationOf(run) : null;
  if (journey && journey.status !== 'passed')
    lines.push(
      `  conversation journey ${journey.status === 'failed' ? 'failed' : 'did not run'}: ${journey.reason}`,
    );
  for (const old of runs)
    if (old.supersededBy === run.sha)
      lines.push(`  replaces ${short(old.sha)}, superseded while held at ${old.heldAt}`);
  return lines;
}

async function unfinished(host: Host, run: Run): Promise<boolean> {
  if (!FINAL.has(run.state)) return true;
  return (
    run.state === 'held' &&
    run.heldAt === 'rehearsal' &&
    (await host.approved(run.sha, rehearsalId(run)))
  );
}

export function rehearsalId(run: Run | null): string | null {
  const rehearsal = run?.steps?.rehearsal;
  return rehearsal?.done ? `${rehearsal.base} ${rehearsal.at}` : null;
}

async function advance(host: Host, run: Run, stopBefore: string | null): Promise<TickResult> {
  for (const step of stepsFor(run)) {
    if (stepProgress(run, step) === 'done') continue;
    if (activationBoundary(run) === 'before' && (await host.cancelRequested(run.sha))) {
      const refusal = await markCancelled(host, run);
      return refusal
        ? refusedResult(host, run, { refused: refusal }, step)
        : { state: 'cancelled', sha: run.sha, step, message: run.message };
    }
    if (step === stopBefore) {
      const moved = applyRunEvent(run, 'stopBefore', {
        message: `stopped before ${step} on request`,
      });
      if (moved.refused) return refusedResult(host, run, moved, step);
      await host.saveRun(run);
      return { state: 'stopped', sha: run.sha, step };
    }
    try {
      if (step === 'activate') {
        if (run.steps.rehearsal!.base !== (await host.liveDir())) {
          host.log(run.sha, 'live release changed since the rehearsal; rehearsing again');
          delete run.steps.rehearsal;
          delete run.approved;
          await host.saveRun(run);
          return advance(host, run, stopBefore);
        }
        const free = await host.freeBytes();
        if (judgeDisk(free) === 'refuse')
          throw new StepFailed(
            step,
            `only ${Number.isFinite(free) ? `${gb(free)} GB` : 'an unknown amount'} free under the data directory; ${gb(DISK.refuseBytes)} GB is the least a backup needs. Free space, then run botroom-release retry`,
          );
        run.steps.activate = { started: host.now() };
        await host.saveRun(run);
      }
      const detail: StepDetail =
        step === 'replay'
          ? await replayCases(host, run)
          : step === CONVERSATION_STEP
            ? await conversationJourney(host, run)
            : await host[step](run);
      (run.steps as Record<StepName, object>)[step] = {
        ...run.steps[step],
        ...detail,
        done: true,
        at: host.now(),
      };
      if (run.waitingSince) delete run.waitingSince[step];
      if (step === 'rehearsal' && (detail as RehearsalDetail).verdict === 'hold') {
        if (!(await host.approved(run.sha, rehearsalId(run))))
          throw new StepHeld(
            step,
            `rehearsal held: ${(detail as RehearsalDetail).reasons.join('; ')}`,
            detail,
          );
        run.steps[step]!.approvedBy = 'botroom-release approve';
      }
      await host.saveRun(run);
      if (step === 'record') await warnIfDiskLow(host, run);
    } catch (error) {
      if (step === 'e2e' && error instanceof StepWaiting && (await host.cancelRequested(run.sha))) {
        const refusal = await markCancelled(host, run);
        return refusal
          ? refusedResult(host, run, { refused: refusal }, step)
          : { state: 'cancelled', sha: run.sha, step, message: run.message };
      }
      return settle(host, run, step, error);
    }
  }
  const finished = applyRunEvent(run, run.scope === 'verify' ? 'verify' : 'goLive', {
    finishedAt: host.now(),
  });
  if (finished.refused) return refusedResult(host, run, finished);
  await host.saveRun(run);
  return { state: run.state, sha: run.sha };
}

async function replayCases(host: Host, run: Run): Promise<StepDetail> {
  const detail = await host.replay(run);
  for (const item of detail.replay.cases)
    if (item.verdict !== 'passed')
      host.log(
        run.sha,
        `replay ${item.id}: ${item.verdict}${item.quarantined ? ' (quarantined)' : ''}`,
      );
  if (detail.replay.referenceTask?.metTargets === false)
    host.log(
      run.sha,
      `reference task over its target: ${JSON.stringify(detail.replay.referenceTask)}`,
    );
  return detail;
}

async function conversationJourney(host: Host, run: Run): Promise<StepDetail> {
  try {
    const detail = await host[CONVERSATION_STEP](run);
    if (detail.conversation?.status === 'failed')
      host.log(run.sha, `conversation journey failed: ${detail.conversation.reason}`);
    return detail;
  } catch (error) {
    const reason = (error as Error | undefined)?.message ?? String(error);
    host.log(run.sha, `conversation journey not executed: ${reason}`);
    return { conversation: { status: NOT_EXECUTED, reason } };
  }
}

export const conversationOf = (run: Run): ConversationRecord | NotExecuted =>
  run.steps?.[CONVERSATION_STEP]?.conversation ?? {
    status: NOT_EXECUTED,
    reason: 'the release did not run the step',
  };

export const evidenceOf = (run: Run, finishedAt: string) => ({
  status: 'DEPLOYED_AND_SMOKED',
  release: run.steps.stage!.id,
  digest: run.steps.stage!.digest,
  source: run.sha,
  tree: run.steps.source!.tree,
  previous: run.steps.activate!.previous,
  approved: Boolean(run.steps.rehearsal!.approvedBy),
  replay: replayOf(run),
  referenceTask: referenceTaskOf(run),
  conversationJourney: conversationOf(run),
  steps: run.steps,
  finishedAt,
});

export const referenceTaskOf = (run: Run): ReferenceTaskCounts | NotExecuted =>
  run.steps?.replay?.replay?.referenceTask ?? {
    status: NOT_EXECUTED,
    reason: 'the release did not run the step',
  };

export const replayOf = (run: Run): ReplayRecord | NotExecuted =>
  run.steps?.replay?.replay ?? {
    status: NOT_EXECUTED,
    reason: 'the release did not run the step',
  };

async function warnIfDiskLow(host: Host, run: Run) {
  try {
    const free = await host.freeBytes();
    if (judgeDisk(free) === 'ok') return;
    host.log(
      run.sha,
      `${Number.isFinite(free) ? `${gb(free)} GB` : 'unknown space'} free under the data directory; warning the owner`,
    );
    await host.notify('low-disk', run.sha);
  } catch (error) {
    host.log(run.sha, `disk warning failed: ${(error as Error | undefined)?.message ?? error}`);
  }
}

async function settle(host: Host, run: Run, step: StepName, error: unknown): Promise<TickResult> {
  if (error instanceof StepWaiting) {
    const since = ((run.waitingSince ??= {})[step] ??= host.now());
    const waited = Date.parse(host.now()) - Date.parse(since);
    if (!(error.limitMs && waited > error.limitMs)) {
      const moved = applyRunEvent(run, 'wait', { message: error.message });
      if (moved.refused) return refusedResult(host, run, moved, step);
      if (step === 'activate') delete run.steps.activate;
      await host.saveRun(run);
      return { state: 'waiting', sha: run.sha, step, message: error.message };
    }
    error = new StepFailed(
      step,
      `${error.message}; gave up after ${Math.round(waited / 60_000)} minutes`,
    );
  }
  const message = (error as Error | undefined)?.message ?? String(error);
  host.log(run.sha, `${step}: ${message}`);
  const switched =
    activationBoundary(run) === 'switched' ||
    (step === 'activate' && Boolean((error as StepFailed | undefined)?.detail?.switched));
  if (error instanceof StepHeld) {
    const moved = applyRunEvent(run, 'hold', { heldAt: step, message });
    if (moved.refused) return refusedResult(host, run, moved, step);
    await host.saveRun(run);
    await host.notify('held', run.sha);
    return { state: 'held', sha: run.sha, step, message };
  }
  if (!switched) {
    const replay = (error as StepFailed | undefined)?.detail?.replay as ReplayRecord | undefined;
    if (step === 'replay' && replay) run.steps.replay = { ...run.steps.replay, replay };
    const moved = applyRunEvent(run, 'fail', { failedStep: step, message });
    if (moved.refused) return refusedResult(host, run, moved, step);
    await host.saveRun(run);
    await host.notify('failed', run.sha);
    return { state: 'failed', sha: run.sha, step, message };
  }
  if (run.steps.rehearsal?.schemaChanged) {
    const moved = applyRunEvent(run, 'healthFail', {
      failedStep: step,
      message: `${message}; schema changed, so not rolled back`,
    });
    if (moved.refused) return refusedResult(host, run, moved, step);
    await host.saveRun(run);
    await host.notify('held', run.sha);
    return { state: 'unhealthy', sha: run.sha, step, message: run.message };
  }
  if (step === 'activate' && (error as StepFailed | undefined)?.detail)
    run.steps.activate = { ...run.steps.activate, ...(error as StepFailed).detail };
  let moved: ReturnType<typeof applyRunEvent>;
  try {
    run.rollback = await host.rollback(run);
    moved = applyRunEvent(run, 'rollBack', { failedStep: step, message });
  } catch (rollbackError) {
    moved = applyRunEvent(run, 'healthFail', {
      failedStep: step,
      message: `${message}; rollback failed: ${(rollbackError as Error).message}`,
    });
  }
  if (moved.refused) return refusedResult(host, run, moved, step);
  await host.saveRun(run);
  await host.notify(run.state === 'rolled-back' ? 'rolled-back' : 'held', run.sha);
  return { state: run.state, sha: run.sha, step, message: run.message };
}
