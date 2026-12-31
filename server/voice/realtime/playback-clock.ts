import { CLIENT_OUTPUT_RATE } from './protocol.ts';

export function createPlaybackClock(now: () => number = Date.now) {
  let endsAt = 0;
  return {
    add(bytes: number): void {
      endsAt = Math.max(endsAt, now()) + (bytes / 2 / CLIENT_OUTPUT_RATE) * 1000;
    },
    remainingMs(): number {
      return Math.max(0, endsAt - now());
    },
    clear(): void {
      endsAt = 0;
    },
  };
}
