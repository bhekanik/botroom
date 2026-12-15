import { ladderOf, retryClassOf } from '../../contracts/index.ts';

import type { Ladder } from '../../contracts/index.ts';

export const MAX_ATTEMPTS = 3;
export const LIVE_WINDOW_MS = 24 * 3600_000;
export const MIN = 60_000;
export const LADDER = Object.freeze({
  fast: [1 * MIN, 5 * MIN, 30 * MIN],
  slow: [30 * MIN, 120 * MIN, 360 * MIN],
});
export const isLimit = (kind: unknown): boolean => retryClassOf(kind) === 'quota';
export type FailureSpeed = Ladder;
export const speedOf = (kind: string): FailureSpeed | null =>
  retryClassOf(kind) === 'transient' ? ladderOf(kind) : null;
