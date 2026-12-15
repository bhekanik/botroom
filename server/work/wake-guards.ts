import type { DatabaseSync } from 'node:sqlite';
import type { Timestamp } from './units.ts';
import type { WakeResult } from './wake.ts';

export const MAX_WORK_WAKES_PER_HOUR = 6;
export const MIN_UNATTENDED_WAKE_MS = 15 * 60_000;
const HOUR_MS = 3_600_000;
const HOURLY_CAP_DEFER_MS = 30 * 60_000;

export type WakeGuardResult =
  | { blocked: false }
  | { blocked: true; deferUntil: Timestamp; reason: 'quiet_window' | 'spend_cap' | 'hourly_cap' };

export function clampUnattendedWakeAt(
  value: number | undefined,
  now: Timestamp,
  unattended: boolean,
): number | undefined {
  if (!unattended || typeof value !== 'number' || !Number.isFinite(value)) return value;
  const floor = now + MIN_UNATTENDED_WAKE_MS;
  return value < floor ? floor : value;
}

export const clampWorkWake = (
  value: number | null | undefined,
  now: Timestamp,
  unattended?: boolean,
): number | null => clampUnattendedWakeAt(value ?? undefined, now, Boolean(unattended)) ?? null;

export function deferWorkWakeIfBlocked(options: {
  db: DatabaseSync;
  botId: string;
  account: string;
  now: Timestamp;
  quietDefer?: (botId: string, account: string, at: Timestamp) => Timestamp | null;
  spendBlocked?: (botId: string, account: string) => boolean;
}): WakeGuardResult {
  const { db, botId, account, now, quietDefer, spendBlocked } = options;
  if (quietDefer) {
    const allowed = quietDefer(botId, account, now);
    if (allowed === null) {
      return { blocked: true, deferUntil: now + 24 * HOUR_MS, reason: 'quiet_window' };
    }
    if (allowed > now) {
      return { blocked: true, deferUntil: allowed, reason: 'quiet_window' };
    }
  }
  if (spendBlocked?.(botId, account)) {
    return { blocked: true, deferUntil: now + HOUR_MS, reason: 'spend_cap' };
  }
  const recent = Number(
    (
      db
        .prepare(
          `SELECT COUNT(*) AS n FROM wake_runs
           WHERE botId=? AND trigger='due' AND created>=? AND status IN ('pending','running','delivered','recorded','failed','interrupted')`,
        )
        .get(botId, now - HOUR_MS) as { n: number } | undefined
    )?.n ?? 0,
  );
  if (recent >= MAX_WORK_WAKES_PER_HOUR) {
    return { blocked: true, deferUntil: now + HOURLY_CAP_DEFER_MS, reason: 'hourly_cap' };
  }
  return { blocked: false };
}

const OUTCOME_HEAD: Record<string, string> = {
  continue: 'Continuing',
  wait: 'Waiting',
  ask: 'Needs you',
  done: 'Done',
  blocked: 'Blocked',
};

export function wakeResultText(item: { title: string }, result: WakeResult): string {
  const out = result.outcome;
  const head = out ? (OUTCOME_HEAD[out.outcome] ?? 'Finished') : 'Finished without a run outcome';
  const lines = [`Wake result for "${item.title}" · ${head}`];
  if (out?.reason) lines.push(out.reason);
  if (out?.nextAction) lines.push(`Next: ${out.nextAction}`);
  if (out?.waitingOn) lines.push(`Waiting on: ${out.waitingOn}`);
  if (out?.evidence) lines.push(`Evidence: ${out.evidence}`);
  if (result.text) lines.push(result.text);
  return lines.join('\n');
}

export function changeResultText(
  item: { title: string },
  watch: { url: string },
  result: WakeResult,
): string {
  const out = result.outcome;
  const head = out ? (OUTCOME_HEAD[out.outcome] ?? 'Finished') : 'Finished without a run outcome';
  const lines = [`Change result for "${item.title}" · ${head}`, `Source changed: ${watch.url}`];
  if (out?.reason) lines.push(out.reason);
  if (out?.nextAction) lines.push(`Next: ${out.nextAction}`);
  if (out?.waitingOn) lines.push(`Waiting on: ${out.waitingOn}`);
  if (out?.evidence) lines.push(`Evidence: ${out.evidence}`);
  if (result.text) lines.push(result.text);
  return lines.join('\n');
}
