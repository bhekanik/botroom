export function requestsDailyBrief(text: string | undefined): boolean {
  return /\b(?:(?:give me|have|get|want|need|read me|do) (?:a|my|the|today['’]s) (?:(?:daily|morning|evening) )?brief(?:ing)?(?=\s*(?:[.!?,]|$|for today\b))|(?:daily|morning|evening) briefing\b|catch me up(?: on (?:today|my day))?(?=\s*(?:[.!?,]|$)))/i.test(
    text ?? '',
  );
}

export const BRIEF_ALREADY_REQUESTED =
  'This briefing is already covered. Do not announce another lookup or repeat the briefing.';

export function createCallerTranscriptTracker(maxAgeMs = 20_000) {
  let briefRequested = false;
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
    duplicateBrief(text: string | undefined): boolean {
      if (!requestsDailyBrief(text)) return false;
      const duplicate = briefRequested;
      briefRequested = true;
      return duplicate;
    },
    speechStarted(): void {
      briefRequested = false;
      interim = '';
      lastInterim = '';
      lastFinal = '';
      awaitingFinal = true;
    },
    delta(chunk: string): string {
      if (!interim && !awaitingFinal) briefRequested = false;
      interim += chunk;
      const clean = interim.trim();
      if (clean) lastInterim = clean;
      return clean;
    },
    completed(transcript: string): string {
      if (!interim && !awaitingFinal) briefRequested = false;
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
