const HELD_OUTPUT_MS = 6_000;

export function createToolOutputs(host: {
  sendJson: (payload: unknown) => void;
  requestReply: () => void;
  isClosed: () => boolean;
  mustHold: () => boolean;
}) {
  const held: Array<{ callId: string; output: string; reply: boolean }> = [];
  let timer: ReturnType<typeof setTimeout> | null = null;

  const stopTimer = (): void => {
    if (timer) clearTimeout(timer);
    timer = null;
  };

  const sendNow = (callId: string, output: string): void => {
    if (host.isClosed()) return;
    host.sendJson({
      type: 'conversation.item.create',
      item: { type: 'function_call_output', call_id: callId, output },
    });
  };

  const flush = (): void => {
    stopTimer();
    if (host.isClosed() || held.length === 0) return;
    const batch = held.splice(0);
    for (const item of batch) sendNow(item.callId, item.output);
    if (batch.some((item) => item.reply)) host.requestReply();
  };

  return {
    sendNow,
    flush,
    deliver(callId: string, output: string, reply = true): void {
      if (host.isClosed()) return;
      if (!host.mustHold()) {
        sendNow(callId, output);
        if (reply) host.requestReply();
        return;
      }
      held.push({ callId, output, reply });
      if (timer) return;
      timer = setTimeout(flush, HELD_OUTPUT_MS);
      timer.unref?.();
    },
    stopTimer,
    clear(): void {
      stopTimer();
      held.length = 0;
    },
  };
}
