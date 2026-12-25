import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { calculateCost } from '@earendil-works/pi-ai';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { openrouterProvider } from '@earendil-works/pi-ai/providers/openrouter';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { fakeOpenRouter } from './openrouter-fixture.ts';
import { untimed } from '../fixtures/untimed.ts';
import { v1 } from './v1-data.ts';
import { viaV1 } from './surface-client.ts';
import { fake } from './fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { AssistantMessage, JsonObject, Usage } from '@earendil-works/pi-ai';

import type { Access } from '../../server/access/index.ts';
import type { RuntimeOptions } from '../../server/runtime/compose.ts';

export { ctx, randomUUID };
type Choice = NonNullable<RuntimeOptions['modelChoices']>[number];
export const LUNA: Choice = {
  provider: 'openai',
  id: 'gpt-6-luna',
  name: 'GPT-6 Luna',
  input: ['text', 'image'],
};
export const SOL: Choice = {
  provider: 'openai',
  id: 'gpt-6-sol',
  name: 'GPT-6 Sol',
  input: ['text', 'image'],
};
export const ASTRA: Choice = {
  provider: 'openai',
  id: 'gpt-6-astra',
  name: 'GPT-6 Astra',
  input: ['text', 'image'],
};
const GROK = 'x-ai/grok-4.7',
  HAIKU = 'anthropic/claude-haiku-5.5';
export const OUT_OF_CREDITS =
  '429 {"error":{"type":"insufficient_quota","message":"You exceeded your current quota, please check your plan and billing details."}}';

export type ModelCall = {
  provider: string;
  id: string;
  apiKey: string | undefined;
  input: string;
  step: number;
  prompt: string;
};
export type Step = {
  error?: string;
  text?: string;
  tool?: [name: string, args: JsonObject];
  partial?: string;
  hang?: boolean;
};
export type Script = {
  current: (call: ModelCall) => Step | undefined;
  hanging?: (call: ModelCall) => void;
};

export function scripted(calls: ModelCall[], script: Script) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.setProvider(openrouterProvider());
  m.streamSimple = (model, context, options = {}) => {
    context = { ...context, messages: untimed(context.messages) };
    const last = context.messages.findLastIndex((x) => x.role === 'user');
    const raw = context.messages[last]?.content;
    const input =
      typeof raw === 'string'
        ? raw
        : (raw || [])
            .filter((c) => c.type === 'text')
            .map((c) => (c as { text: string }).text)
            .join('\n');
    const step = context.messages.slice(last + 1).filter((x) => x.role === 'toolResult').length;
    const call: ModelCall = {
      provider: model.provider,
      id: model.id,
      apiKey: options.apiKey,
      input,
      step,
      prompt: JSON.stringify([context.systemPrompt, context.messages]),
    };
    calls.push(call);
    const plan = script.current(call) ?? { text: 'Done.' };
    const usage: Usage = {
      input: 1000,
      output: 500,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 1500,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    };
    calculateCost(model, usage);
    const base = {
      role: 'assistant' as const,
      api: model.api,
      provider: model.provider,
      model: model.id,
      timestamp: Date.now(),
    };
    const stream = createAssistantMessageEventStream();
    const fail = (content: AssistantMessage['content'], errorMessage: string | undefined) => {
      const message: AssistantMessage = {
        ...base,
        content,
        stopReason: 'error',
        errorMessage,
        usage: { ...usage, output: 0, cost: { ...usage.cost, total: 0 } },
      };
      stream.push({ type: 'error', reason: 'error', error: message });
      stream.end(message);
    };
    queueMicrotask(() => {
      stream.push({ type: 'start', partial: { ...base, content: [], stopReason: 'stop', usage } });
      if (plan.hang) {
        const aborted = () => {
          const message: AssistantMessage = { ...base, content: [], stopReason: 'aborted', usage };
          stream.push({ type: 'error', reason: 'aborted', error: message });
          stream.end(message);
        };
        if (options.signal?.aborted) aborted();
        else options.signal?.addEventListener('abort', aborted, { once: true });
        script.hanging?.(call);
        return;
      }
      if (plan.partial) {
        const content: AssistantMessage['content'] = [{ type: 'text', text: plan.partial }];
        stream.push({
          type: 'text_start',
          contentIndex: 0,
          partial: { ...base, content, stopReason: 'stop', usage },
        });
        stream.push({
          type: 'text_delta',
          contentIndex: 0,
          delta: plan.partial,
          partial: { ...base, content, stopReason: 'stop', usage },
        });
        return fail(content, plan.error);
      }
      if (plan.error) return fail([], plan.error);
      const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
        ...base,
        usage,
        content: plan.tool
          ? [{ type: 'toolCall', id: randomUUID(), name: plan.tool[0], arguments: plan.tool[1] }]
          : [{ type: 'text', text: plan.text! }],
        stopReason: plan.tool ? 'toolUse' : 'stop',
      };
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
    });
    return stream;
  };
  return m;
}

export async function household(
  t: TestContext,
  { media }: { media?: RuntimeOptions['media'] } = {},
) {
  const calls: ModelCall[] = [],
    script: Script = { current: () => undefined };
  const dir = await mkdtemp(join(tmpdir(), 'botroom-fallback-'));
  const remote = fakeOpenRouter();
  const original = { log: console.log, error: console.error, warn: console.warn };
  for (const name of ['log', 'error', 'warn'] as const) console[name] = () => {};
  const runtime = await createRuntime(dir, {
    models: scripted(calls, script),
    modelChoices: [LUNA, SOL, ASTRA],
    keySecret: 'test-secret-that-is-long-enough-1234',
    openrouter: { fetch: remote.fetch },
    media,
  });
  const access = fake<Access>({
    identity: async (headers) => ({
      accountId: (headers as Record<string, string>)['x-test-account']!,
      context: 'ctx',
      owner: (headers as Record<string, string>)['x-test-account'] === 'bk',
    }),
  });
  const server = createHttpServer(runtime, { access, publicOrigin: 'http://127.0.0.1' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    Object.assign(console, original);
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const as = (who: string) => ({
    post: async (path: string, body: unknown) => {
      const res = await viaV1(url, path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-account': who },
        body: JSON.stringify(body),
      });
      return { status: res.status, body: v1(path, await res.json()) };
    },
    get: async (path: string) =>
      v1(path, await (await viaV1(url, path, { headers: { 'x-test-account': who } })).json()),
  });
  const send = async (account: string, chatId: string, text: string) =>
    (
      await runtime.submit(chatId, text, randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account,
      })
    ).wait(ctx);
  const owner = as('bk'),
    partner = as('b-account');
  return { dir, url, runtime, calls, script, remote, owner, partner, send };
}
type Household = Awaited<ReturnType<typeof household>>;
export const until = async (check: () => unknown, ms = 4000) => {
  for (let i = 0; i < ms / 20 && !(await check()); i++)
    await new Promise((resolve) => setTimeout(resolve, 20));
};
export const runs = (h: Household, chatId: string) =>
  h.runtime.store.db
    .prepare('SELECT id, requestId, status FROM runs WHERE chatId=? ORDER BY created, rowid')
    .all(chatId);
export const inputs = async (h: Household, chatId: string) =>
  (await h.runtime.monitor(chatId)).entries.filter((e) => e.kind === 'botroom.input');
export const texts = async (h: Household, chatId: string) =>
  (await h.runtime.monitor(chatId)).entries
    .flatMap((e) => e.model || [])
    .filter((m): m is AssistantMessage => m.role === 'assistant')
    .map((m) =>
      m.errorMessage
        ? `ERR ${m.model}`
        : `${m.model}: ${(m.content[0] as { text?: string } | undefined)?.text}`,
    );
export const settled = (h: Household, chatId: string) => until(() => !h.runtime.store.run(chatId));
export const retry = (h: Household, chatId: string, extra = {}, who = h.owner) =>
  who.post('/api/messages/retry', { chatId, actionId: randomUUID(), ...extra });
