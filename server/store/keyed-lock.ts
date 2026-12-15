type KeyState = { running: number; waiting: (() => void)[] };

export class KeyedLock {
  #limit: number;
  #keys = new Map<string, KeyState>();
  constructor(limit = 1) {
    if (!Number.isInteger(limit) || limit < 1)
      throw new RangeError('KeyedLock limit must be a positive integer.');
    this.#limit = limit;
  }
  async run<T>(key: string, work: () => T | Promise<T>): Promise<T> {
    let state = this.#keys.get(key);
    if (!state) {
      state = { running: 0, waiting: [] };
      this.#keys.set(key, state);
    }
    if (state.running < this.#limit) state.running += 1;
    else await new Promise<void>((resolve) => state.waiting.push(resolve));
    try {
      return await work();
    } finally {
      const next = state.waiting.shift();
      if (next) next();
      else if (--state.running === 0) this.#keys.delete(key);
    }
  }
}
