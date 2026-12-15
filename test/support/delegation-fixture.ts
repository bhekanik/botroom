import assert from 'node:assert/strict';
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
import type { AssistantMessage, JsonObject, ToolResultMessage, Usage } from '@earendil-works/pi-ai';

import type { Access } from '../../server/access/index.ts';
import type { RuntimeOptions } from '../../server/runtime/compose.ts';

export const B = 'account:b-account';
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
export const GROK = 'x-ai/grok-4.7';
export const OUT_OF_CREDITS =
  '429 {"error":{"type":"insufficient_quota","message":"You exceeded your current quota, please check your plan and billing details."}}';

export type ModelCall = {
  provider: string;
  id: string;
  apiKey: string | undefined;
  input: string;
  step: number;
};
type ToolStep = [name: string, args: JsonObject];
export type Step = {
  error?: string;
  text?: string;
  tool?: ToolStep;
  tools?: ToolStep[];
  partial?: string;
  hang?: boolean;
  wait?: Promise<unknown>;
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
    const answer = plan.wait ? (fn: () => void) => plan.wait!.then(fn) : queueMicrotask;
    answer(() => {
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
      const calls_ = plan.tools ?? (plan.tool ? [plan.tool] : null);
      const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
        ...base,
        usage,
        content: calls_
          ? calls_.map(([name, args]) => ({
              type: 'toolCall',
              id: randomUUID(),
              name,
              arguments: args,
            }))
          : [{ type: 'text', text: plan.text! }],
        stopReason: calls_ ? 'toolUse' : 'stop',
      };
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
    });
    return stream;
  };
  return m;
}

export async function household(t: TestContext) {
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
  const chain = async (who: string, models: unknown) => {
    const client = who === 'owner' ? owner : partner;
    const current = (await client.get('/api/state')).modelFallback;
    const result = await client.post('/api/v1/model-fallback', {
      models,
      expectedRevision: current.revision,
    });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return result.body;
  };
  return { dir, runtime, calls, script, remote, owner, partner, send, chain };
}
type Household = Awaited<ReturnType<typeof household>>;
export const reply = async (h: Household, chatId: string) =>
  (await h.runtime.monitor(chatId)).entries
    .flatMap((e) => e.model || [])
    .findLast((m): m is AssistantMessage => m.role === 'assistant');
export const toolResults = async (h: Household, chatId: string) =>
  (await h.runtime.monitor(chatId)).entries
    .flatMap((e) => e.model || [])
    .filter((m): m is ToolResultMessage => m.role === 'toolResult');
export const until = async (check: () => unknown, ms = 4000) => {
  for (let i = 0; i < ms / 20 && !check(); i++)
    await new Promise((resolve) => setTimeout(resolve, 20));
};
