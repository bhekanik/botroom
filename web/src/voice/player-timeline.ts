export const CHARS_PER_SECOND = 15;

export function estimateChunkDuration(text: string): number {
  return Math.max(1.5, text.trim().length / CHARS_PER_SECOND);
}

export function totalDuration(durations: readonly number[]): number {
  let sum = 0;
  for (const d of durations) {
    if (Number.isFinite(d) && d > 0) sum += d;
  }
  return sum;
}

export function globalPosition(
  durations: readonly number[],
  chunk: number,
  localSec: number,
): number {
  let sum = 0;
  for (let i = 0; i < chunk && i < durations.length; i++) {
    sum += durations[i] ?? 0;
  }
  const chunkLimit = durations[chunk] ?? 0;
  const clamped = Number.isFinite(localSec) ? Math.max(0, localSec) : 0;
  return sum + (chunkLimit > 0 ? Math.min(chunkLimit, clamped) : clamped);
}

export function locateGlobalTime(
  durations: readonly number[],
  targetSec: number,
): { chunk: number; offsetSec: number } {
  if (!durations.length) return { chunk: 0, offsetSec: 0 };
  const total = totalDuration(durations);
  const clamped = Math.max(0, Math.min(Math.max(0, total - 0.05), targetSec));
  let cursor = 0;
  for (let i = 0; i < durations.length; i++) {
    const dur = Math.max(0.1, durations[i] ?? 0);
    if (clamped < cursor + dur || i === durations.length - 1) {
      return {
        chunk: i,
        offsetSec: Math.max(0, Math.min(Math.max(0, dur - 0.05), clamped - cursor)),
      };
    }
    cursor += dur;
  }
  return { chunk: 0, offsetSec: 0 };
}

export type SpeechSection = { index: number; startSec: number; text: string };

export function chunkSections(
  chunks: readonly string[],
  durations: readonly number[],
): SpeechSection[] {
  const result: SpeechSection[] = [];
  let cursor = 0;
  for (let i = 0; i < chunks.length; i++) {
    result.push({ index: i, startSec: cursor, text: chunks[i] ?? '' });
    const d = durations[i] ?? 0;
    if (Number.isFinite(d) && d > 0) cursor += d;
  }
  return result;
}

export function chunkMarkRatios(durations: readonly number[]): number[] {
  if (durations.length <= 1) return [];
  const total = totalDuration(durations);
  if (total <= 0) return [];
  const marks: number[] = [];
  let cursor = 0;
  for (let i = 0; i < durations.length - 1; i++) {
    const d = durations[i] ?? 0;
    if (Number.isFinite(d) && d > 0) cursor += d;
    const ratio = cursor / total;
    if (ratio > 0.03 && ratio < 0.97) marks.push(ratio);
  }
  return marks;
}

export function formatClock(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const paddedSecs = String(secs).padStart(2, '0');
  if (hours > 0) return `${hours}:${String(mins).padStart(2, '0')}:${paddedSecs}`;
  return `${mins}:${paddedSecs}`;
}

export type MediaSessionHandlers = {
  onPlay: () => void;
  onPause: () => void;
  onSeekBackward: (offset: number) => void;
  onSeekForward: (offset: number) => void;
  onSeekTo: (time: number) => void;
  onStop: () => void;
};

export function syncMediaSession(
  info: {
    title: string;
    state: 'playing' | 'paused';
    position: number;
    duration: number;
    rate: number;
  },
  handlers: MediaSessionHandlers,
): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
  const session = navigator.mediaSession;
  try {
    if (typeof MediaMetadata !== 'undefined') {
      session.metadata = new MediaMetadata({
        title: info.title || 'Botroom read aloud',
        artist: 'Botroom',
      });
    }
    session.playbackState = info.state;
    if (typeof session.setPositionState === 'function' && info.duration > 0) {
      session.setPositionState({
        duration: info.duration,
        playbackRate: info.rate,
        position: Math.max(0, Math.min(info.duration, info.position)),
      });
    }
    session.setActionHandler('play', handlers.onPlay);
    session.setActionHandler('pause', handlers.onPause);
    session.setActionHandler('stop', handlers.onStop);
    session.setActionHandler('seekbackward', (details) =>
      handlers.onSeekBackward(details.seekOffset ?? 30),
    );
    session.setActionHandler('seekforward', (details) =>
      handlers.onSeekForward(details.seekOffset ?? 15),
    );
    session.setActionHandler('seekto', (details) => {
      if (typeof details.seekTime === 'number') handlers.onSeekTo(details.seekTime);
    });
  } catch {}
}

export function clearMediaSession(): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
  const session = navigator.mediaSession;
  try {
    session.playbackState = 'none';
    for (const action of [
      'play',
      'pause',
      'stop',
      'seekbackward',
      'seekforward',
      'seekto',
    ] as const) {
      session.setActionHandler(action, null);
    }
  } catch {}
}
