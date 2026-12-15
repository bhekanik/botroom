import { BUDGET, chooseTrigger, isWarmCacheDue } from '../prompt/context-budget.ts';

import type { ChatRow, Store } from '../../store/index.ts';
import type { ContextBudget, CutTrigger } from '../prompt/context-budget.ts';

export type ContextFacts = {
  budget: ContextBudget | null;
  last: { tokens: number; at: number } | null;
};
type DreamJob = { id: string; status?: string };
export type ContextFlushDeps = {
  store: Pick<Store, 'chat'>;
  dream: {
    requested(botId: string, requestId: string): boolean;
    runningFor(botId: string): unknown;
    start(
      source: { chatId: string; requestId: string },
      options: { kind: 'flush'; only: true },
    ): DreamJob;
    wait(jobId: string): Promise<DreamJob | null | undefined>;
  };
  compactions: { cuts(chatId: string): number };
  costs: { idleChats(window: { from: number; to: number }): Iterable<string> };
  facts: (chat: ChatRow) => ContextFacts;
  isBusy: (chatId: string) => Promise<boolean> | boolean;
  compact: (chatId: string, trigger: CutTrigger) => Promise<unknown>;
  closed?: () => boolean;
  now?: () => number;
  log?: (chatId: string, text: string) => void;
};
export type ContextFlush = ReturnType<typeof createContextFlush>;

export const SWEEP_MS = 5 * 60_000;
const SWEEP_WINDOW_MS = 7 * 86_400_000,
  SWEEP_LIMIT = 3;
export const FLUSH_WAIT_MS = 30_000;

export function idleTrigger({
  budget,
  lastInput,
  idleMs,
}: {
  budget: ContextBudget | null;
  lastInput: number | null;
  idleMs: number;
}): CutTrigger | null {
  if (!budget || lastInput === null) return null;
  return chooseTrigger({
    overBudget: lastInput >= budget.compactAt,
    warmCacheDue: isWarmCacheDue(budget, { lastInput, idleMs }),
  });
}

export function flushedSourceUnchanged(
  seen: Pick<ContextFacts, 'last'>,
  again: Pick<ContextFacts, 'last'>,
): boolean {
  return !!seen.last && again.last?.at === seen.last.at;
}

export function createContextFlush({
  store,
  dream,
  compactions,
  costs,
  facts,
  isBusy,
  compact,
  closed = () => false,
  now = Date.now,
  log = () => {},
}: ContextFlushDeps) {
  const running = new Map<string, Promise<void>>(),
    refused = new Set<string>();
  let sweeping: Promise<void> | null = null;

  const eligible = (chat: ChatRow) => chat && !chat.parentId;

  function flush(chatId: string): Promise<void> {
    const chat = store.chat(chatId);
    if (closed() || !eligible(chat)) return Promise.resolve();
    const requestId = `flush:${chat.id}:${compactions.cuts(chat.id)}`;
    if (dream.requested(chat.botId, requestId)) return running.get(chat.id) ?? Promise.resolve();
    if (dream.runningFor(chat.botId)) return Promise.resolve();
    let job: DreamJob;
    try {
      job = dream.start({ chatId: chat.id, requestId }, { kind: 'flush', only: true });
    } catch (error) {
      if (!refused.has(requestId)) {
        refused.add(requestId);
        log(
          chat.id,
          `Saving what this conversation learned before it is condensed did not start: ${(error as { message?: string }).message}`,
        );
      }
      return Promise.resolve();
    }
    const pass: Promise<void> = dream
      .wait(job.id)
      .then(
        (done) => {
          if (done?.status !== 'completed' && done?.status !== 'no-op')
            log(
              chat.id,
              'Saving what this conversation learned before it is condensed did not finish; it will be condensed anyway.',
            );
        },
        () => {},
      )
      .finally(() => {
        if (running.get(chat.id) === pass) running.delete(chat.id);
      });
    running.set(chat.id, pass);
    return pass;
  }

  function afterRun(chatId: string) {
    try {
      const chat = store.chat(chatId);
      const { budget, last } = facts(chat);
      if (budget && last && last.tokens >= budget.warnAt) void flush(chatId);
    } catch {}
  }

  async function settled(chatId: string) {
    const pass = running.get(chatId);
    if (!pass) return;
    let timer!: NodeJS.Timeout;
    await Promise.race([
      pass,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, FLUSH_WAIT_MS);
        timer.unref?.();
      }),
    ]);
    clearTimeout(timer);
  }

  function sweep(at = now()) {
    if (sweeping) return sweeping;
    const pass = (async () => {
      const from = at - SWEEP_WINDOW_MS,
        to = at - BUDGET.warmCacheIdleMs;
      let cuts = 0;
      for (const chatId of costs.idleChats({ from, to })) {
        if (closed() || cuts >= SWEEP_LIMIT) break;
        try {
          const chat = store.chat(chatId);
          if (!eligible(chat)) continue;
          const seen = facts(chat);
          if (
            !seen.last ||
            !idleTrigger({
              budget: seen.budget,
              lastInput: seen.last.tokens,
              idleMs: at - seen.last.at,
            })
          )
            continue;
          if (await isBusy(chatId)) continue;
          await flush(chatId);
          const again = facts(chat);
          const trigger =
            flushedSourceUnchanged(seen, again) && !(await isBusy(chatId))
              ? idleTrigger({
                  budget: again.budget,
                  lastInput: again.last!.tokens,
                  idleMs: at - again.last!.at,
                })
              : null;
          if (!trigger) continue;
          cuts++;
          await compact(chatId, trigger);
        } catch (error) {
          if (!closed())
            log(
              chatId,
              `Condensing an idle conversation did not finish: ${(error as { message?: string }).message}`,
            );
        }
      }
    })().finally(() => {
      sweeping = null;
    });
    sweeping = pass;
    return pass;
  }

  return {
    flush,
    afterRun,
    settled,
    sweep,
    close: async () => {
      await Promise.allSettled([sweeping, ...running.values()]);
    },
  };
}
