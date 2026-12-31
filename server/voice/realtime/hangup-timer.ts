const MAX_PLAYBACK_WAIT_MS = 20_000;

export function createHangupTimer(onHangup: (reason: string) => void) {
  let pending: { reason: string; awaitingGoodbye: boolean } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let done = false;

  const arm = (delayMs: number): void => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(hangUp, delayMs);
    timer.unref?.();
  };

  const cancel = (): void => {
    if (timer) clearTimeout(timer);
    timer = null;
    pending = null;
  };

  function hangUp(): void {
    if (done || !pending) return;
    const { reason } = pending;
    cancel();
    done = true;
    onHangup(reason);
  }

  return {
    schedule(reason: string, awaitingGoodbye: boolean, delayMs: number): void {
      if (done) return;
      pending = { reason, awaitingGoodbye };
      arm(delayMs);
    },
    replyFinished(reply: {
      spokeNow: boolean;
      spokeSinceUser: boolean;
      remainingMs: number;
    }): boolean {
      if (!pending) return false;
      if (!reply.spokeNow && (pending.awaitingGoodbye || !reply.spokeSinceUser)) return false;
      if (reply.remainingMs <= 0) hangUp();
      else arm(Math.min(reply.remainingMs, MAX_PLAYBACK_WAIT_MS));
      return true;
    },
    cancel,
  };
}
