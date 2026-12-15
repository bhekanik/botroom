export class SpeechRequest<Result> {
  declare controller: AbortController;
  declare consumers: Set<object>;
  declare settled: boolean;
  declare retire: () => void;
  declare promise: Promise<Result>;
  constructor(start: (signal: AbortSignal) => Result | Promise<Result>, retire: () => void) {
    this.controller = new AbortController();
    this.consumers = new Set();
    this.settled = false;
    this.retire = retire;
    this.promise = Promise.resolve()
      .then(() => start(this.controller.signal))
      .finally(() => {
        this.settled = true;
      });
  }

  async subscribe(signal?: AbortSignal | null): Promise<Result> {
    signal?.throwIfAborted();
    const consumer = {};
    this.consumers.add(consumer);
    let cancel: (() => void) | undefined;
    try {
      return await new Promise<Result>((resolve, reject) => {
        cancel = () => {
          this.consumers.delete(consumer);
          if (!this.settled && this.consumers.size === 0) {
            this.retire();
            this.controller.abort(signal!.reason);
          }
          reject(signal!.reason);
        };
        signal?.addEventListener('abort', cancel, { once: true });
        this.promise.then(resolve, reject);
      });
    } finally {
      signal?.removeEventListener('abort', cancel!);
      this.consumers.delete(consumer);
    }
  }
}
