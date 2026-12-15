const LEVEL = 0.6;
const NEEDED_MS = 400;
const LONGEST_STEP_MS = 100;
const FALSE_ALLOWED = 2;

export class BargeIn {
  private speechMs = 0;
  private lastAt: number | null = null;
  private pending = false;
  private falseCount = 0;

  get allowed(): boolean {
    return this.falseCount < FALSE_ALLOWED;
  }

  restart(): void {
    this.falseCount = 0;
    this.pending = false;
    this.reset();
  }

  reset(): void {
    this.speechMs = 0;
    this.lastAt = null;
  }

  heard(level: number, now: number): boolean {
    const step = Math.min(now - (this.lastAt ?? now), LONGEST_STEP_MS);
    this.lastAt = now;
    this.speechMs = Math.max(0, this.speechMs + (level >= LEVEL ? step : -step / 2));
    return this.speechMs >= NEEDED_MS;
  }

  began(): void {
    this.pending = true;
  }

  settled(words: boolean): boolean {
    if (!this.pending) return false;
    this.pending = false;
    if (words) return false;
    this.falseCount++;
    return true;
  }
}
