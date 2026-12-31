export function createCallerTranscriptTracker(maxAgeMs = 20_000) {
  let interim = '';
  let lastInterim = '';
  let lastFinal = '';
  let lastFinalAt = 0;
  let awaitingFinal = false;
  const waiters = new Set<() => void>();

  function resolveWaiters(): void {
    for (const notify of waiters) notify();
    waiters.clear();
  }

  return {
    speechStarted(): void {
      interim = '';
      lastInterim = '';
      lastFinal = '';
      awaitingFinal = true;
    },
    delta(chunk: string): string {
      interim += chunk;
      const clean = interim.trim();
      if (clean) lastInterim = clean;
      return clean;
    },
    completed(transcript: string): string {
      interim = '';
      lastInterim = '';
      awaitingFinal = false;
      const clean = transcript.trim();
      if (clean) {
        lastFinal = clean;
        lastFinalAt = Date.now();
      }
      resolveWaiters();
      return clean;
    },
    waitForFinal(timeoutMs = 900, isClosed: () => boolean = () => false): Promise<void> {
      if (!awaitingFinal || isClosed()) return Promise.resolve();
      return new Promise((resolve) => {
        const done = () => {
          clearTimeout(timer);
          waiters.delete(done);
          resolve();
        };
        const timer = setTimeout(done, timeoutMs);
        timer.unref?.();
        waiters.add(done);
      });
    },
    pending(): string {
      return lastInterim;
    },
    current(): string | undefined {
      if (lastInterim) return lastInterim;
      if (lastFinal && Date.now() - lastFinalAt <= maxAgeMs) return lastFinal;
      return undefined;
    },
    reset(): void {
      resolveWaiters();
    },
  };
}
