import { join } from 'node:path';
import { journeysTargets, judge as judgeJourneys } from './journeys.ts';
import type { ReleaseConfig } from './config.ts';
import type { exec } from './exec.ts';
import type { GateAnswer, JourneysLook, JourneysPlan } from './journeys.ts';
import type { Run } from './run.ts';

export function journeysAsker({
  config,
  journeyExec,
  log,
}: {
  config: ReleaseConfig;
  journeyExec: typeof exec;
  log: (sha: string, line: string) => void;
}) {
  async function askJourneys(
    target: string,
    sha: string,
    verb: string,
    shard: string | null = null,
    timeoutMs = 60_000,
  ): Promise<GateAnswer> {
    const result = await journeyExec(
      'ssh',
      [
        '-F',
        '/dev/null',
        '-i',
        join(config.configDir, 'journeys_key'),
        '-o',
        'IdentitiesOnly=yes',
        '-o',
        `UserKnownHostsFile=${join(config.configDir, 'journeys_known_hosts')}`,
        '-o',
        'StrictHostKeyChecking=yes',
        '-o',
        'BatchMode=yes',
        '-o',
        'ConnectTimeout=15',
        target,
        `${verb} ${sha}${shard ? ` ${shard}` : ''}`,
      ],
      { timeoutMs },
    );
    if (result.code !== 0) {
      try {
        const refused = JSON.parse(result.out.trim().split('\n').pop()!) as GateAnswer;
        if (refused.state === 'refused') return refused;
      } catch {}
      return {
        state: 'unreachable',
        error: `ssh exited ${result.code}: ${result.out.trim().slice(-200)}`,
      };
    }
    try {
      const answer = JSON.parse(result.out.trim().split('\n').pop()!) as GateAnswer;
      return answer.sha === sha && (answer.shard ?? null) === shard
        ? answer
        : { state: 'unreachable', error: 'the answer was for another commit or shard' };
    } catch {
      return { state: 'unreachable', error: `unreadable answer: ${result.out.trim().slice(-200)}` };
    }
  }

  async function lookAtJourneys(
    run: Run,
    verb: string,
    timeoutMs?: number,
  ): Promise<JourneysLook & { states: Map<string, string> }> {
    const targets = journeysTargets(config.journeys);
    const plan: JourneysPlan = run.journeys!;
    const asks = targets.map(async (target) => {
      const mine = plan.shards.filter((entry) => entry.target === target && !entry.result);
      const probe = mine.length ? null : plan.shards[0];
      const answers = await Promise.all(
        (mine.length ? mine : [probe!]).map(async (entry): Promise<[string, GateAnswer]> => [
          entry.shard ?? '',
          await askJourneys(target, run.sha, mine.length ? verb : 'status', entry.shard, timeoutMs),
        ]),
      );
      return {
        target,
        answers: mine.length ? answers : [],
        answered: answers.every(
          ([, answer]) => !['unreachable', 'refused', 'busy'].includes(answer.state),
        ),
      };
    });
    const seen = await Promise.all(asks);
    const answers = new Map(seen.flatMap((entry) => entry.answers));
    const reachable = seen.filter((entry) => entry.answered).map((entry) => entry.target);
    for (const { target, answers: list } of seen)
      for (const [shard, answer] of list)
        if (['unreachable', 'refused', 'busy'].includes(answer.state))
          log(
            run.sha,
            `journeys ${shard || 'all'} on ${target}: ${answer.state}${answer.error ? ` (${answer.error})` : answer.reason ? ` (${answer.reason})` : answer.load ? ` (load ${answer.load} per CPU)` : ''}`,
          );
    const look = judgeJourneys(plan, { answers, reachable, now: new Date().toISOString() });
    run.journeys = look.plan;
    for (const move of look.moves) {
      log(run.sha, `journeys ${move.shard ?? 'all'} moved from ${move.from} to ${move.to}`);
      const answer = await askJourneys(move.to, run.sha, 'start', move.shard);
      const entry = run.journeys.shards.find((item) => item.shard === move.shard)!;
      if (['queued', 'running', 'done'].includes(answer.state)) entry.taken = true;
      answers.set(move.shard ?? '', answer);
    }
    return {
      ...look,
      plan: run.journeys,
      states: new Map([...answers].map(([shard, answer]) => [shard, answer.state])),
    };
  }

  return { askJourneys, lookAtJourneys };
}
