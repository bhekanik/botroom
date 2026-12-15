import { createHash } from 'node:crypto';
import { quietWake, wakeReply } from '../wake.ts';
import { describeSource } from './arrival-source.ts';
import type { Automation } from '../schedules/automation.ts';
import type { Wake, WakeResult } from '../wake.ts';
import type { ArrivalWake, ArrivalWakeTarget } from '../wake-runs.ts';
import type { WatchedItem } from '../watches.ts';
import type { ArrivalReaders, ArrivalTarget } from './arrival-readers.ts';
import type { ArrivalSource } from './arrival-source.ts';
import type { Arrivals, WatchSources, WatchSourceRow } from './watch-sources.ts';
import type { Clock } from '../units.ts';

const HEADS: Readonly<Record<string, string>> = Object.freeze({
  continue: 'Continuing',
  wait: 'Waiting',
  ask: 'Needs you',
  done: 'Done',
  blocked: 'Blocked',
});

type ArrivalRunnerDeps = {
  sources: WatchSources;
  readers: ArrivalReaders;
  authorize: (target: ArrivalTarget) => (connectionId: string, dispatch?: boolean) => void;
  wake: Pick<Wake, 'claim' | 'settle' | 'advance' | 'failureOf' | 'hookFailed'>;
  runArrivalWake: (target: ArrivalWakeTarget, arrival: ArrivalWake) => Promise<WakeResult>;
  deliver: (
    wakeId: string,
    target: { title: string; workItemId: string | null },
    content: string,
    result: WakeResult,
  ) => void;
  automation: Pick<Automation, 'state' | 'requester'>;
  standingDone: (watchId: string, key: string) => number;
  suppressed: (scheduleId: string) => boolean;
  needsReconnect?: (target: ArrivalTarget) => boolean;
  watchedItem: (itemId: string) => WatchedItem | null;
  closing: () => boolean;
  now?: Clock;
  log: (text: string) => void;
};
type Live = {
  target: ArrivalTarget;
  description: string;
  item: WatchedItem | null;
  standing: readonly string[];
};
type Thrown = { message?: unknown } | null | undefined;

function standingNotice(standingDone: number) {
  return `Done on its own: ${standingDone} standing ${standingDone === 1 ? 'action' : 'actions'}. Undo is in Settings.`;
}

export function arrivalResultText(
  title: string,
  count: number,
  result: Pick<WakeResult, 'outcome' | 'text'>,
  standingDone = 0,
): string {
  const out = result.outcome;
  const head = out ? (HEADS[out.outcome] ?? 'Finished') : 'Finished without a run outcome';
  const lines = [`Arrival result for "${title}" · ${head}`, `New items: ${count}`];
  if (out?.reason) lines.push(out.reason);
  if (out?.nextAction) lines.push(`Next: ${out.nextAction}`);
  if (out?.waitingOn) lines.push(`Waiting on: ${out.waitingOn}`);
  if (out?.evidence) lines.push(`Evidence: ${out.evidence}`);
  if (standingDone) lines.push(standingNotice(standingDone));
  if (result.text) lines.push(result.text);
  return lines.join('\n');
}

export function createArrivalRunner(deps: ArrivalRunnerDeps) {
  const { sources, readers, wake } = deps;
  const now = deps.now ?? Date.now;

  function liveOf(row: WatchSourceRow): Live | 'gone' | 'paused' {
    const state = deps.automation.state(row.watchId);
    const account = deps.automation.requester(row.watchId);
    if (!state || state.spec.type !== 'arrival_watch' || account !== row.account) return 'gone';
    if (!state.enabled || deps.suppressed(row.watchId)) return 'paused';
    const item = row.workItemId ? deps.watchedItem(row.workItemId) : null;
    if (row.workItemId && !item) return 'gone';
    if (item && ['pausing', 'paused'].includes(item.status)) return 'paused';
    if (item && !['open', 'waiting', 'blocked'].includes(item.status)) return 'gone';
    const source = JSON.parse(row.argsJson) as ArrivalSource['args'];
    return {
      target: {
        watchId: row.watchId,
        account: row.account,
        botId: row.botId,
        chatId: row.chatId,
        tool: row.tool,
        args: source,
      },
      description: describeSource({ tool: row.tool, args: source }, state.spec.label),
      item,
      standing: state.spec.standing ?? [],
    };
  }

  const keyOf = (row: WatchSourceRow, arrivals: Arrivals): string => {
    const digest = createHash('sha256')
      .update([...arrivals.hashes].sort().join(','))
      .digest('hex');
    const tries = (
      sources.db
        .prepare('SELECT COUNT(*) AS n FROM wake_runs WHERE watchId=? AND fingerprint LIKE ?')
        .get(row.watchId, `${digest.slice(0, 24)}.%`) as { n: number }
    ).n;
    return `${digest.slice(0, 24)}.${tries}`;
  };

  async function wakeFor(
    row: WatchSourceRow,
    live: Live,
    arrivals: Arrivals,
    previousCheck: number | null,
  ): Promise<void> {
    const title = live.item?.title ?? live.description;
    const key = keyOf(row, arrivals);
    const id = wake.claim({
      item: {
        id: row.workItemId ?? row.watchId,
        title,
        botId: row.botId,
        account: row.account,
      },
      dueAt: now(),
      trigger: 'watch',
      watchId: row.watchId,
      fingerprint: key,
    });
    if (!id) return;
    sources.recordWake(row.watchId, now());
    let result: WakeResult | null | undefined;
    try {
      result = await deps.runArrivalWake(
        {
          botId: row.botId,
          account: row.account,
          title,
          item: live.item,
          standing: live.standing,
          mailboxId:
            row.tool === 'mail_search' ? String(live.target.args.accountId ?? '') || null : null,
        },
        {
          watchId: row.watchId,
          key,
          description: live.description,
          tool: row.tool,
          count: arrivals.count,
          previousCheck,
          lastChecked: now(),
        },
      );
      if (!result || result.error)
        throw new Error(result?.error || 'The arrival wake returned no result.');
      const actions = deps.standingDone(row.watchId, key);
      const content = arrivalResultText(title, arrivals.count, result, actions);
      const quiet = quietWake(result);
      if (!quiet && actions)
        result = {
          ...result,
          text: [wakeReply(result), standingNotice(actions)].filter(Boolean).join('\n'),
        };
      if (!wake.settle(id, quiet ? 'record' : 'deliver', result, content)) return;
      sources.admit(row.watchId, arrivals.hashes);
      if (!quiet) {
        try {
          deps.deliver(id, { title, workItemId: row.workItemId }, content, result);
        } catch (error) {
          wake.hookFailed({ title }, 'its notification', error);
        }
      }
    } catch (error) {
      const message = String((error as Thrown)?.message || error).slice(0, 800);
      wake.advance(id, 'fail', { error: message }, wake.failureOf(result));
      sources.failed(sources.get(row.watchId) ?? row);
      deps.log(`Arrival wake for "${title}" failed: ${message}`);
    }
  }

  async function check(row: WatchSourceRow): Promise<void> {
    const live = liveOf(row);
    if (live === 'gone') {
      sources.remove(row.watchId);
      return;
    }
    if (live === 'paused') {
      sources.defer(row.watchId, now() + row.everyMinutes * 60_000);
      return;
    }
    const reader = readers[row.tool];
    if (!reader) {
      sources.defer(row.watchId, now() + row.everyMinutes * 60_000);
      return;
    }
    if (deps.needsReconnect?.(live.target)) {
      sources.defer(row.watchId, now() + row.everyMinutes * 60_000);
      return;
    }
    const controller = new AbortController();
    const active = () =>
      !deps.closing() &&
      liveOf(row) !== 'gone' &&
      liveOf(row) !== 'paused' &&
      sources.get(row.watchId) !== null;
    let seen;
    try {
      seen = await reader.read(live.target, {
        active,
        signal: controller.signal,
        authorize: deps.authorize(live.target),
      });
    } catch (error) {
      const message = String((error as Thrown)?.message ?? error).slice(0, 240);
      const authExpired =
        (error as { reason?: unknown } | null)?.reason === 'needs_reconnect' ||
        /needs_reconnect|sign in again|Reconnect .* in Settings/i.test(message);
      if (authExpired) {
        sources.defer(row.watchId, now() + row.everyMinutes * 60_000);
        deps.log(`Watch "${live.description}" paused until account reconnects: ${message}`);
        return;
      }
      const failures = sources.failed(row);
      deps.log(`Watch "${live.description}" could not check (${failures}): ${message}`);
      return;
    }
    if (!active()) return;
    const previousCheck = row.lastChecked;
    const arrivals = sources.observe(row, seen);
    if (!arrivals) return;
    if (!sources.mayWake(row, now())) {
      deps.log(
        `Watch "${live.description}" has new items but its bot reached the hourly wake limit.`,
      );
      return;
    }
    await wakeFor(sources.get(row.watchId) ?? row, live, arrivals, previousCheck);
  }

  async function tick(): Promise<void> {
    for (const row of sources.due(now())) {
      if (deps.closing()) return;
      try {
        await check(row);
      } catch (error) {
        deps.log(`Arrival check: ${String((error as Thrown)?.message ?? error).slice(0, 240)}`);
      }
    }
  }

  return { tick, check };
}

export type ArrivalRunner = ReturnType<typeof createArrivalRunner>;
