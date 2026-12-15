import type { ActivityState } from '../activity';
import { beats, performanceAt, turns, type Beat, type PerformanceFrame } from './performance';

export type FacePerformance = { seed: string; state: ActivityState; words: string };

export class PerformancePlayback {
  readonly seed: string;
  readonly state: ActivityState;
  elapsed = 0;
  private lastNow: number;
  private words: string;
  private wordChanges: number[] = [];
  private horizon = 0;
  private beatList: Beat[] = [];
  private turnList: number[] = [];

  constructor(input: FacePerformance, now: number) {
    this.seed = input.seed;
    this.state = input.state;
    this.words = input.words;
    this.lastNow = now;
  }

  at(now: number, words: string, paused: boolean): PerformanceFrame {
    const delta = now - this.lastNow;
    if (!paused && delta >= 0 && delta <= 100) this.elapsed += delta;
    this.lastNow = now;
    if (words !== this.words) {
      this.words = words;
      if (!paused) this.wordChanges.push(this.elapsed);
      this.horizon = 0;
    }
    if (this.elapsed >= this.horizon) {
      this.horizon = this.elapsed + 30_000;
      this.beatList = beats(this.seed, this.state, this.horizon);
      this.turnList = turns(this.seed, this.horizon, this.wordChanges);
    }
    const current = this.beatList.findLastIndex((beat) => beat.start <= this.elapsed);
    const turn = this.turnList.findLastIndex((start) => start <= this.elapsed);
    return performanceAt(
      this.state,
      this.elapsed,
      this.beatList.slice(Math.max(0, current - 1), current + 1),
      turn < 0 ? [] : [this.turnList[turn]!],
    );
  }
}
