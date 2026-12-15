export class DreamFailure extends Error {
  declare phase: string;
  declare category: string;
  constructor(phase: string, category: string) {
    super(phase === 'inference' ? 'Invalid dream response.' : 'Invalid dream proposal.');
    this.phase = phase;
    this.category = category;
  }
}
export class DreamConflict extends Error {
  declare category: string;
  declare checks: string[];
  constructor(category: string, checks: string[] = []) {
    super(`Dream ${category}.`);
    this.category = category;
    this.checks = checks;
  }
}
