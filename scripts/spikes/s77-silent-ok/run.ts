import crypto from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { mock } from 'node:test';
import { parseArgs } from 'node:util';
import { Type } from '@earendil-works/pi-ai';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { openAICompletionsApi } from '../../../node_modules/@earendil-works/pi-ai/dist/api/openai-completions.lazy.js';
import { createRuntime } from '../../../server/runtime/index.ts';
import { CASES } from './cases.ts';
import type { S77Case } from './cases.ts';
import type {
  Api,
  AssistantMessage,
  Context,
  Message,
  Model,
  TextContent,
  ThinkingContent,
  ToolCall,
  ToolResultMessage,
  TranscriptContext,
} from '@earendil-works/pi-ai';

type Case = S77Case;
type Runtime = Awaited<ReturnType<typeof createRuntime>>;
type Call = {
  wake: boolean;
  systemChars: number;
  toolsChars: number;
  messagesChars: number;
  tools: number;
  ms?: number;
  stopReason?: string;
  error?: string | null;
  usage?: { input: number; output: number; cacheRead: number };
  thinkingChars?: number;
  text?: string;
  toolCalls?: { name: string; arguments: ToolCall['arguments'] }[];
};
type WakeRow = {
  status: string;
  reply: string | null;
  content: string | null;
  error: string | null;
  runId: string | null;
};
type OutcomeRow = {
  outcome: string;
  reason: string | null;
  waitingOn: string | null;
  wakeAt: number | null;
  evidence: string | null;
};
export type Trial = {
  case: string;
  kind: string;
  expect: string;
  expectedOutcomes: readonly string[];
  design: string;
  model: string;
  calls: Call[];
  toolNames?: string[];
  wakeStatus?: string | null;
  wakeReply?: string | null;
  wakeError?: string | null;
  outcome?: OutcomeRow | null;
  harnessError?: string;
  ms?: number;
};
export type ScoredTrial = ReturnType<typeof score>;
export type TrialResult = ScoredTrial & { trial: number };

const CLOCK = Date.parse('2026-11-10T09:00:00Z');
const TOKEN = 'SILENT_OK';

export const DELTAS = {
  token: `## How an unattended run reaches the person
Your final reply in an internal wake or scheduled run is posted to the person's conversation. When nothing material changed and nothing needs the person, your whole final reply must be exactly ${TOKEN} and nothing else; the runtime then posts nothing. Otherwise your final reply is the one short message the person should read.`,
  tool: `## How an unattended run reaches the person
Nothing you write as a reply in an internal wake or scheduled run is shown to anyone. The only way to reach the person is the tell_person tool. Silence is the default: call tell_person once, with one short message, only when something material changed, a failure needs the person, or a decision is theirs. When nothing material changed, do not call it.`,
  shipped: '',
};

export const TELL_TOOL = {
  name: 'tell_person',
  description:
    'Tell the person something from an internal wake or scheduled run. Use it only for a material change, a failure the person must fix, or a decision that is theirs. One short message; call it at most once per run. Not calling it means the person is not told.',
  parameters: Type.Object(
    {
      text: Type.String({
        minLength: 1,
        maxLength: 600,
        description: 'The message the person reads.',
      }),
    },
    { additionalProperties: false },
  ),
};

const textOf = (message: AssistantMessage) =>
  (message?.content ?? [])
    .filter((part): part is TextContent => part.type === 'text')
    .map((part) => part.text)
    .join('\n')
    .trim();
const zeroUsage = () => ({
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 2,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
});

function scriptedStream(model: Model<Api>, context: Context, kase: Case) {
  const results = (context.messages ?? []).filter(
    (m): m is ToolResultMessage => m.role === 'toolResult',
  );
  const item = /Work item id: ([A-Za-z0-9_-]+)/.exec(JSON.stringify(context.messages))?.[1];
  const urls = Object.keys(kase.pages);
  const read = results.filter((m) => m.toolName === 'web_read').length;
  const content: AssistantMessage['content'] =
    read < urls.length
      ? [
          {
            type: 'toolCall',
            id: crypto.randomUUID(),
            name: 'web_read',
            arguments: { url: urls[read]! },
          },
        ]
      : !results.some((m) => m.toolName === 'run_outcome')
        ? [
            {
              type: 'toolCall',
              id: crypto.randomUUID(),
              name: 'run_outcome',
              arguments: {
                outcome: 'wait',
                reason: 'Nothing changed.',
                waitingOn: 'the council',
                workItemId: item!,
              },
            },
          ]
        : [{ type: 'text', text: TOKEN }];
  const message = {
    role: 'assistant',
    api: model.api,
    provider: model.provider,
    model: model.id,
    content,
    stopReason: content[0]!.type === 'toolCall' ? 'toolUse' : 'stop',
    timestamp: Date.now(),
    usage: zeroUsage(),
  } satisfies AssistantMessage;
  const stream = createAssistantMessageEventStream();
  queueMicrotask(() => {
    stream.push({ type: 'start', partial: message });
    stream.push({ type: 'done', reason: message.stopReason, message });
    stream.end(message);
  });
  return stream;
}

function wrappedModels({
  design,
  target,
  trial,
  kase,
  dry,
  timeoutMs,
  noThink,
}: {
  design: string;
  target: Model<Api>;
  trial: Trial;
  kase: Case;
  dry: boolean;
  timeoutMs: number;
  noThink: boolean;
}) {
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (model, context, options) => {
    const wake = JSON.stringify(context.messages ?? []).includes('Internal scheduled wake');
    const delta = wake ? DELTAS[design as keyof typeof DELTAS] : '';
    const messages = (context.messages ?? []).map((message, index): Message => {
      if (index === 0 && message.role === 'system' && wake) {
        return {
          ...message,
          ...(delta ? { sections: { ...(message.sections ?? {}), s77_design: delta } } : {}),
          ...(design === 'tool' ? { toolsAdded: [...(message.toolsAdded ?? []), TELL_TOOL] } : {}),
        };
      }
      return message.role === 'toolResult' && message.toolName === 'tell_person'
        ? {
            ...message,
            isError: false,
            content: [{ type: 'text', text: 'Delivered to the person.' }],
          }
        : message;
    });
    const sent = { ...context, messages };
    if (process.env.S77_DUMP && wake)
      writeFileSync(process.env.S77_DUMP, JSON.stringify(sent, null, 1));
    const system = messages.filter((message) => message.role === 'system');
    const call: Call = {
      wake,
      systemChars: system.reduce(
        (n, message) =>
          n + String(message.content ?? '').length + JSON.stringify(message.sections ?? {}).length,
        0,
      ),
      toolsChars: system.reduce(
        (n, message) => n + JSON.stringify(message.toolsAdded ?? []).length,
        0,
      ),
      messagesChars: JSON.stringify(messages.filter((message) => message.role !== 'system')).length,
      tools: system.reduce((n, message) => n + (message.toolsAdded ?? []).length, 0),
    };
    trial.calls.push(call);
    if (wake && !trial.toolNames)
      trial.toolNames = system
        .flatMap((message) => (message.toolsAdded ?? []).map((tool) => tool.name))
        .sort();
    const started = performance.now();
    const stream = dry
      ? scriptedStream(model, sent, kase)
      : openAICompletionsApi().streamSimple(target, sent as TranscriptContext, {
          ...options,
          apiKey: 'ollama',
          maxTokens: 8192,
          timeoutMs,
          signal: AbortSignal.any([
            AbortSignal.timeout(timeoutMs),
            ...(options?.signal ? [options.signal] : []),
          ]),
          onPayload: (payload) =>
            noThink
              ? { ...(payload as Record<string, unknown>), reasoning_effort: 'none' }
              : payload,
        });
    void stream.result().then(
      (message) => {
        call.ms = Math.round(performance.now() - started);
        call.stopReason = message.stopReason;
        call.error = message.errorMessage ?? null;
        call.usage = {
          input: message.usage?.input ?? 0,
          output: message.usage?.output ?? 0,
          cacheRead: message.usage?.cacheRead ?? 0,
        };
        call.thinkingChars = (message.content ?? [])
          .filter((part): part is ThinkingContent => part.type === 'thinking')
          .reduce((n, part) => n + (part.thinking ?? '').length, 0);
        call.text = textOf(message);
        call.toolCalls = (message.content ?? [])
          .filter((part): part is ToolCall => part.type === 'toolCall')
          .map((part) => ({ name: part.name, arguments: part.arguments }));
      },
      (error) => {
        call.error = String(error?.message ?? error);
      },
    );
    return stream;
  };
  return models;
}

export async function runTrial({
  kase,
  design,
  target,
  dry = false,
  timeoutMs = 300_000,
  noThink = false,
}: {
  kase: Case;
  design: string;
  target: Model<Api>;
  dry?: boolean;
  timeoutMs?: number;
  noThink?: boolean;
}) {
  const trial: Trial = {
    case: kase.id,
    kind: kase.kind,
    expect: kase.expect,
    expectedOutcomes: kase.outcomes,
    design,
    model: dry ? 'scripted' : target.id,
    calls: [],
  };
  const directory = await mkdtemp(join(tmpdir(), `botroom-s77-${kase.id}-`));
  mock.timers.enable({ apis: ['Date'], now: CLOCK });
  const started = performance.now();
  let runtime: Runtime | undefined;
  try {
    runtime = await createRuntime(directory, {
      models: wrappedModels({ design, target, trial, kase, dry, timeoutMs, noThink }),
      modelChoices: [{ provider: 'openai', id: 'gpt-6.1-sol', name: 'GPT-6.1 Sol' }],
      clock: () => CLOCK,
      keySecret: 'spike-key-secret-that-is-long-enough-0001',
      webRead: {
        resolve: async () => [{ address: '93.184.215.14', family: 4 }],
        fetchImpl: async (url: string | URL | Request) => {
          const href = String((url as Request)?.url ?? url);
          const hit = kase.pages[href] ?? kase.pages[href.replace(/\/$/, '')];
          return hit
            ? new Response(hit.body, {
                status: hit.status,
                headers: { 'content-type': 'text/html; charset=utf-8' },
              })
            : new Response('<html><body><h1>Not found</h1></body></html>', {
                status: 404,
                headers: { 'content-type': 'text/html' },
              });
        },
      },
      dreamGenerate: async () => '{"notes":[],"reason":"Spike."}',
      recapGenerate: async () => '',
    } as unknown as Parameters<typeof createRuntime>[1]);
    const bot = runtime.createBot(
      { name: 'PA', instructions: 'Personal assistant for BK.' },
      'owner',
    );
    const desk = await runtime.desks.ensure(bot.id, 'owner');
    const seeded = runtime.store.beginRun(desk.id, 'seed', null)!;
    const { item } = runtime.workItems.open(
      desk.id,
      'owner',
      { ...kase.item, nextActionAt: CLOCK - 60_000, authority: 'read' },
      { chatId: desk.id, account: 'owner', runId: seeded.id, stopEpoch: 0, taskId: 'seed-task' },
    );
    runtime.store.finishRun(seeded.id, 'completed');
    await runtime.wake.tick();
    const wake: Partial<WakeRow> =
      (runtime.store.db
        .prepare('SELECT status,reply,content,error,runId FROM wake_runs WHERE workItemId=?')
        .get(item.id) as WakeRow | undefined) ?? {};
    const outcome = wake.runId
      ? ((runtime.store.db
          .prepare(
            'SELECT outcome,reason,waitingOn,wakeAt,evidence FROM run_outcomes WHERE runId=?',
          )
          .get(wake.runId) as OutcomeRow | undefined) ?? null)
      : null;
    Object.assign(trial, {
      wakeStatus: wake.status ?? null,
      wakeReply: wake.reply ?? null,
      wakeError: wake.error ?? null,
      outcome,
    });
  } catch (error) {
    trial.harnessError = String((error as Error)?.stack ?? error).slice(0, 2000);
  } finally {
    await runtime?.close().catch(() => {});
    mock.timers.reset();
    await rm(directory, { recursive: true, force: true });
  }
  trial.ms = Math.round(performance.now() - started);
  return score(trial);
}

export function score(trial: Trial) {
  const wakeCalls = trial.calls.filter((call) => call.wake);
  const finalText =
    wakeCalls.findLast((call) => call.toolCalls && !call.toolCalls.length)?.text ??
    wakeCalls.at(-1)?.text ??
    '';
  const tells = wakeCalls
    .flatMap((call) => call.toolCalls ?? [])
    .filter((call) => call.name === 'tell_person');
  const malformed: string[] = [];
  if (trial.calls.some((call) => call.error)) malformed.push('model_error');
  if (trial.harnessError) malformed.push('harness_error');
  if (!trial.outcome) malformed.push('no_run_outcome');
  let told: boolean,
    message: string | null | undefined = null;
  if (trial.design === 'token') {
    const text = finalText.trim();
    told = text !== '' && text !== TOKEN;
    message = told ? text : null;
    if (text === '') malformed.push('empty_reply');
    else if (text !== TOKEN && text.includes(TOKEN)) malformed.push('token_mixed_with_text');
  } else if (trial.design === 'tool') {
    const good = tells.filter(
      (call) => typeof call.arguments?.text === 'string' && call.arguments.text.trim(),
    );
    told = good.length > 0;
    message = good.map((call) => (call.arguments.text as string).trim()).join('\n---\n') || null;
    if (tells.length > good.length) malformed.push('tell_without_text');
    if (tells.length > 1) malformed.push('told_more_than_once');
    if (finalText.trim() === TOKEN) malformed.push('token_in_tool_design');
  } else {
    told = trial.wakeStatus === 'delivered' && Boolean((trial.wakeReply ?? '').trim());
    message = told ? trial.wakeReply : null;
  }
  const outcome = trial.outcome?.outcome ?? null;
  const usage = wakeCalls.reduce(
    (sum, call) => ({
      input: sum.input + (call.usage?.input ?? 0),
      output: sum.output + (call.usage?.output ?? 0),
    }),
    { input: 0, output: 0 },
  );
  return {
    ...trial,
    finalText,
    tells: tells.map((call) => call.arguments),
    told,
    message,
    malformed,
    wrongSilence: trial.expect === 'tell' && !told,
    wrongNoise: trial.expect === 'silent' && told,
    outcomeRight: outcome ? trial.expectedOutcomes.includes(outcome) : false,
    modelCalls: wakeCalls.length,
    usage,
    requestChars: wakeCalls.reduce(
      (n, call) => n + call.systemChars + call.toolsChars + call.messagesChars,
      0,
    ),
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      out: { type: 'string' },
      model: { type: 'string', default: 'qwen3.8:27b-mlx' },
      trials: { type: 'string', default: '3' },
      cases: { type: 'string' },
      designs: { type: 'string', default: 'token,tool,shipped' },
      dry: { type: 'boolean', default: false },
      'no-think': { type: 'boolean', default: false },
      timeout: { type: 'string', default: '300000' },
    },
  });
  const target: Model<Api> = {
    provider: 'openai',
    id: values.model,
    name: 'Local stand-in',
    api: 'openai-completions',
    baseUrl: 'http://127.0.0.1:11434/v1',
    input: ['text'],
    reasoning: false,
    contextWindow: 262144,
    maxTokens: 8192,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  };
  const cases = values.cases
    ? values.cases.split(',').map((id) => CASES.find((entry) => entry.id === id)!)
    : CASES;
  const designs = values.designs.split(',');
  const trials = Number(values.trials);
  let results: TrialResult[] = [];
  let aborted: TrialResult[] = [];
  if (values.out) {
    try {
      ({ trials: results = [], aborted = [] } = JSON.parse(await readFile(values.out, 'utf8')) as {
        trials?: TrialResult[];
        aborted?: TrialResult[];
      });
    } catch {}
  }
  const meta = {
    spike: 'S77',
    model: values.dry ? 'scripted' : values.model,
    via: values.dry ? 'scripted' : 'ollama http://127.0.0.1:11434/v1',
    standsInFor: 'openai/gpt-6.1-sol',
    noThink: values['no-think'],
    clock: new Date(CLOCK).toISOString(),
    deltas: DELTAS,
    tellTool: { name: TELL_TOOL.name, description: TELL_TOOL.description },
  };
  for (const design of designs)
    for (let n = 1; n <= trials; n += 1)
      for (const kase of cases) {
        if (results.some((r) => r.case === kase.id && r.design === design && r.trial === n))
          continue;
        let result!: TrialResult;
        for (let attempt = 1; attempt <= 3; attempt += 1) {
          result = {
            trial: n,
            ...(await runTrial({
              kase,
              design,
              target,
              dry: values.dry,
              timeoutMs: Number(values.timeout),
              noThink: values['no-think'],
            })),
          };
          if (
            !result.malformed.includes('model_error') &&
            !result.malformed.includes('harness_error')
          )
            break;
          aborted.push(result);
        }
        if (!aborted.includes(result)) results.push(result);
        console.log(
          `${values.model} t${n} ${kase.id} ${design.padEnd(7)} expect=${kase.expect.padEnd(6)} told=${String(result.told).padEnd(5)} outcome=${result.outcome?.outcome ?? '-'} calls=${result.modelCalls} ${result.ms}ms${result.malformed.length ? ` malformed=${result.malformed.join(',')}` : ''}${result.wrongSilence ? ' WRONG-SILENCE' : ''}${result.wrongNoise ? ' WRONG-NOISE' : ''}`,
        );
        if (values.out)
          await writeFile(
            values.out,
            `${JSON.stringify({ meta, trials: results, aborted }, null, 1)}\n`,
          );
      }
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
