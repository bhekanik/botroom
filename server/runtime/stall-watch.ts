import { createHash } from 'node:crypto';
import { isScriptRequest, MAIN_BOT_TOOLS } from '../work/index.ts';
import type { Context } from '@earendil-works/chord/context';
import type { BotRow, ChatRow, RunRow, Store } from '../store/index.ts';
import type { Helpers, Stuck, TrailStep } from '../work/index.ts';
import type { CallArgs, ToolApi, ToolOutput } from './tool-wrapper-contracts.ts';

export const STALL_LIMITS = Object.freeze({
  failures: 4,
  repeats: 4,
  requests: 1_000,
  chars: 500,
  argChars: 300,
  steps: 12,
});

export const POLLING_TOOLS: ReadonlySet<string> = Object.freeze(
  new Set([
    'app_status',
    'browser_tabs',
    'calculate',
    'cloud_action',
    'computer_inventory',
    'datetime',
    'helper_report',
    'job_status',
    'list_bots',
    'list_models',
    'list_secrets',
    'mail_accounts',
    'page_list',
    'work_catalog',
  ]),
);

export type HelperHandOff = {
  handOff(
    stuck: Stuck,
    chat: ChatRow,
    bot: BotRow,
    capture: { run: RunRow; stopEpoch: number },
    context: Context,
  ): Promise<{ status?: string; notice: string } | null>;
};
type Execute = (args: CallArgs, api: ToolApi, context: Context) => Promise<ToolOutput>;
type Watch = {
  last: { runId: string; call: string; count: number } | null;
  failures: string[];
  trail: TrailStep[];
};

const clip = (value: string, chars: number = STALL_LIMITS.chars) => value.slice(0, chars);
const stableJson = (value: unknown): string => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableJson(item)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(',')}}`;
};
const callKey = (name: string, args: unknown): string =>
  `${name}\0${createHash('sha256')
    .update(stableJson(args ?? {}))
    .digest('hex')}`;
const textOf = (output: ToolOutput) =>
  output.output.map((part) => (part.type === 'text' ? part.text : `[${part.type}]`)).join('');

export function createStallWatch({
  store,
  helpers,
  stopEpochs,
  text,
  handOff,
}: {
  store: Pick<Store, 'chat' | 'bot' | 'run' | 'thread'>;
  helpers: Pick<Helpers, 'stall' | 'trace'>;
  stopEpochs: { get(chatId: string): number | undefined };
  text: (value: unknown) => ToolOutput;
  handOff: () => HelperHandOff;
}) {
  const watches = new Map<string, Watch>();
  const keyOf = (chatId: string, rootRunId: string) => `${chatId}\n${rootRunId}`;

  const watchFor = (key: string): Watch => {
    const watch = watches.get(key) ?? { last: null, failures: [], trail: [] };
    watches.delete(key);
    watches.set(key, watch);
    if (watches.size > STALL_LIMITS.requests) watches.delete(watches.keys().next().value!);
    return watch;
  };

  function step(watch: Watch, chat: ChatRow, entry: TrailStep, helper: boolean) {
    watch.trail.push(entry);
    if (watch.trail.length > STALL_LIMITS.steps) watch.trail.shift();
    if (helper) helpers.trace(chat.id, watch.trail);
  }

  async function stuck(
    why: string,
    chat: ChatRow,
    run: RunRow,
    watch: Watch,
    helper: boolean,
    context: Context,
  ): Promise<{ status?: string; notice: string } | null> {
    if (helper)
      return helpers.stall(chat.id, { why, trail: watch.trail })
        ? {
            status: 'stalled',
            notice: `${why}. Botroom stopped this helper and gave your main bot your trail. Stop now: do not call another tool or file a report.`,
          }
        : null;
    return handOff()
      .handOff(
        {
          why,
          brief: `Take over this request: the main bot stalled (${why}). Do what was asked, and do not repeat its failed steps unless you change them.`,
        },
        chat,
        store.bot(chat.botId),
        { run, stopEpoch: stopEpochs.get(chat.id) || 0 },
        context,
      )
      .catch(() => null);
  }

  function watch(name: string, execute: Execute): Execute {
    return async (args, api, context) => {
      const chat = store.chat(api.conversationId);
      const run = store.run(chat.id);
      if (!run || isScriptRequest(run.requestId)) return execute(args, api, context);
      const helper = store.thread(chat.id)?.kind === 'helper';
      const watch = watchFor(keyOf(chat.id, run.rootRunId));
      const call = callKey(name, args);
      if (!POLLING_TOOLS.has(name) && !MAIN_BOT_TOOLS.has(name)) {
        const same = watch.last?.runId === run.id && watch.last.call === call;
        const count = same ? watch.last!.count + 1 : 1;
        watch.last = { runId: run.id, call, count };
        if (count >= STALL_LIMITS.repeats) {
          const why = `It made the same ${name} call ${count} times in a row, so the repeat did not run`;
          const stopped = await stuck(why, chat, run, watch, helper, context);
          if (stopped) return text(stopped);
        }
      }
      const entry = { tool: name, args: clip(JSON.stringify(args ?? {}), STALL_LIMITS.argChars) };
      try {
        const result = await execute(args, api, context);
        watch.failures = [];
        step(watch, chat, { ...entry, result: clip(textOf(result)) }, helper);
        return result;
      } catch (error) {
        if (
          context.abortSignal?.aborted ||
          !(error instanceof Error) ||
          (error as { code?: unknown }).code === 'slice_budget'
        )
          throw error;
        step(watch, chat, { ...entry, error: clip(error.message) }, helper);
        watch.failures.push(clip(`${name}: ${error.message}`));
        if (watch.failures.length < STALL_LIMITS.failures) throw error;
        const count = watch.failures.length;
        watch.failures = [];
        const stopped = await stuck(
          `${count} tool calls in a row failed`,
          chat,
          run,
          watch,
          helper,
          context,
        );
        if (!stopped) throw error;
        return text({ ...stopped, error: error.message });
      }
    };
  }

  const trailOf = (chatId: string, rootRunId: string): readonly TrailStep[] =>
    watches.get(keyOf(chatId, rootRunId))?.trail ?? [];

  return { watch, trailOf };
}
