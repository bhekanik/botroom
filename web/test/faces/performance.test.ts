import { describe, expect, it } from 'vitest';
import { BEAT_MOVE_MS, PERFORMING, beats, performanceAt, turns } from '@/faces/engine/performance';

describe('the performing face', () => {
  it('replays one seed beat for beat and varies between seeds', () => {
    expect(beats('run-1', 'working', 30_000)).toEqual(beats('run-1', 'working', 30_000));
    expect(turns('run-1', 30_000)).toEqual(turns('run-1', 30_000));
    expect(beats('run-1', 'working', 30_000)).not.toEqual(beats('run-2', 'working', 30_000));
  });

  it('performs in the working states only', () => {
    expect([...PERFORMING].sort()).toEqual(['thinking', 'working', 'writing']);
    for (const still of ['waiting', 'needs-you', 'failed', 'idle'] as const)
      expect(PERFORMING.has(still)).toBe(false);
  });

  it('starts at rest and shows the state’s own expression first', () => {
    const list = beats('run-1', 'thinking', 30_000);
    expect(list[0]!.start).toBeGreaterThanOrEqual(1000);
    const first = performanceAt('thinking', 0, list, turns('run-1', 30_000));
    expect(first.aim).toEqual([0, 0]);
    expect(first.roll).toBe(0);
    expect(first.scale).toBe(1);
    expect(first.expression).toBe('up');
    const mid = performanceAt('thinking', list[0]!.start + BEAT_MOVE_MS, list, []);
    expect(mid.moving).toBe(false);
  });
});
