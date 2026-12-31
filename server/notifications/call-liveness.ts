import type { DatabaseSync } from 'node:sqlite';
import type { CallRow } from './call-store.ts';

export const CALL_AUDIO_LOST_MS = 90_000;
export const CALL_NO_AUDIO_MS = 60 * 60_000;

type AudioState = {
  attached: number;
  lostAt: number | null;
  hungUp: boolean;
  timer?: ReturnType<typeof setTimeout>;
};

export type StaleCall = { callId: string; endedAt: number; reason: 'completed' | 'failed' };

export function createCallLiveness({
  db,
  now,
  audioLostMs = CALL_AUDIO_LOST_MS,
  onStale,
}: {
  db: DatabaseSync;
  now: () => number;
  audioLostMs?: number;
  onStale: (account: string) => void;
}) {
  const audio = new Map<string, AudioState>();

  const forget = (callId: string): void => {
    clearTimeout(audio.get(callId)?.timer);
    audio.delete(callId);
  };

  const staleness = (row: CallRow): StaleCall | null => {
    const state = audio.get(row.id);
    if (!state) {
      const answeredAt = row.answeredAt ?? row.createdAt;
      return now() - answeredAt >= CALL_NO_AUDIO_MS
        ? { callId: row.id, endedAt: answeredAt, reason: 'failed' }
        : null;
    }
    if (state.attached > 0 || state.lostAt === null || now() - state.lostAt < audioLostMs)
      return null;
    return {
      callId: row.id,
      endedAt: state.lostAt,
      reason: state.hungUp ? 'completed' : 'failed',
    };
  };

  return {
    attached(callId: string): void {
      const state = audio.get(callId) ?? { attached: 0, lostAt: null, hungUp: false };
      clearTimeout(state.timer);
      audio.set(callId, { attached: state.attached + 1, lostAt: null, hungUp: false });
    },
    detached(account: string, callId: string, hungUp: boolean): void {
      const state = audio.get(callId);
      if (!state) return;
      state.attached = Math.max(0, state.attached - 1);
      if (state.attached > 0) return;
      state.lostAt = now();
      state.hungUp = hungUp;
      state.timer = setTimeout(() => onStale(account), audioLostMs);
      state.timer.unref?.();
    },
    stale(account: string): StaleCall[] {
      const rows = db
        .prepare("SELECT * FROM calls WHERE account=? AND status='answered'")
        .all(account) as CallRow[];
      return rows.flatMap((row) => staleness(row) ?? []);
    },
    forget,
    close(): void {
      for (const callId of [...audio.keys()]) forget(callId);
    },
  };
}

export type CallLiveness = ReturnType<typeof createCallLiveness>;
