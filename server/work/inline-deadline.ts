import { setImmediate } from 'node:timers/promises';
import type { WorkToolOptions } from './work-tool-contracts.ts';

type Dependencies = WorkToolOptions<object>['deps'];
export const INLINE_SYNTHESIS_BUFFER_MS = 45_000;
export const INLINE_TIMEOUT = Symbol('inline timeout');

export async function beforeInlineDeadline<T>(
  deadline: number,
  start: () => Promise<T>,
): Promise<T | typeof INLINE_TIMEOUT> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) return INLINE_TIMEOUT;
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<typeof INLINE_TIMEOUT>((resolve) => {
      timer = setTimeout(() => resolve(INLINE_TIMEOUT), remaining);
    });
    const result = await Promise.race([timeout, start()]);
    return Date.now() >= deadline ? INLINE_TIMEOUT : result;
  } catch (error) {
    if (Date.now() >= deadline) return INLINE_TIMEOUT;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function inlineTimeoutReply(
  deps: Pick<Dependencies, 'store' | 'stopTree' | 'monitor' | 'modelFallback'>,
  child: string,
  requestId: string,
  name: string,
) {
  const latest = deps.store.latestRun(child);
  const run = latest?.requestId === requestId ? latest : undefined;
  if (run && (run.status === 'running' || run.status === 'expired')) {
    void deps
      .stopTree(child)
      .catch((error: Error) => deps.store.log(child, 'error', error.message));
  }
  const snapshot =
    run && (await Promise.race([deps.monitor(child).catch(() => null), setImmediate(null)]));
  const entries = snapshot?.entries ?? [];
  const start = entries.findLastIndex(
    (entry) => entry.kind === 'botroom.input' && entry.data?.runId === run?.id,
  );
  const partial =
    start < 0
      ? undefined
      : entries
          .slice(start + 1)
          .flatMap((entry) => entry.model ?? [])
          .filter((message) => message.role === 'assistant')
          .flatMap((message) =>
            Array.isArray(message.content)
              ? message.content.filter((part) => part.type === 'text').map((part) => part.text)
              : [message.content],
          )
          .map((text) => text?.trim())
          .filter(Boolean)
          .at(-1);
  return {
    bot: name,
    chatId: child,
    status: 'timed_out',
    reply:
      partial ||
      `${name} did not finish within the inline time budget before the parent turn needed to reply.`,
    note: `${name} timed out before finishing. Report all completed teammate results now and mark any partial reply as unverified.`,
    modelAttempts: run ? deps.modelFallback.attempts(run.id).map(({ at: _at, ...row }) => row) : [],
  };
}
