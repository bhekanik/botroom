import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { openaiCodexProvider } from '@earendil-works/pi-ai/providers/openai-codex';
import { openrouterProvider } from '@earendil-works/pi-ai/providers/openrouter';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { z } from 'zod';
import { normalizeRequest, recordingModels } from '../../evals/replay/cassette.ts';
import { blockNetwork } from '../../evals/replay/no-network.ts';
import { recordingTransport } from '../../evals/replay/recording-transport.ts';
import { subscriptionChoices } from '../../server/models/index.ts';
import type { AssistantMessage, Context } from '@earendil-works/pi-ai';
import type { ModelCallOptions, PiModel, SubscriptionRuntime } from '../../server/models/index.ts';
import type { OpenRouterListing } from '../../evals/replay/recording-transport.ts';

const catalog = createModels();
catalog.setProvider(openaiProvider());
catalog.setProvider(openaiCodexProvider());
catalog.setProvider(openrouterProvider());
function requiredModel(provider: string, id: string): PiModel {
  const model = catalog.getModel(provider, id);
  assert.ok(model);
  return model;
}
const priorCassette = z
  .object({
    model: z.object({ provider: z.string(), id: z.string(), name: z.string() }),
    calls: z.array(z.object({ parts: z.object({ model: z.string() }) })).min(1),
  })
  .parse(
    JSON.parse(readFileSync(new URL('../../evals/cassettes/AU-37.json', import.meta.url), 'utf8')),
  );
const prior = priorCassette.model;
const source = requiredModel(prior.provider, prior.id);
const target = requiredModel('openrouter', `openai/${source.id}`);
const choice = { provider: source.provider, id: source.id, name: source.name };
const selection = {
  provider: source.provider,
  id: source.id,
  authPath: 'unused-offline-test-auth.json',
  via: 'openrouter',
  apiKey: 'offline-account-key-not-a-credential',
  maxTokens: 32_000,
};
const twin = { id: target.id, name: 'OpenAI: GPT-6.1 Sol', canonical_slug: target.id };

function fixture({
  ready = false,
  configured = source,
  publicSource = source,
  paidTarget = target,
  listed = [twin],
  response = 'offline response',
  stopReason = 'stop',
}: {
  ready?: boolean;
  configured?: PiModel | null;
  publicSource?: PiModel | null;
  paidTarget?: PiModel | null;
  listed?: OpenRouterListing[];
  response?: string;
  stopReason?: 'stop' | 'error';
} = {}) {
  const counts = { paid: 0, primary: 0, auth: 0, refresh: 0, list: 0 };
  const dispatches: { model: PiModel; context: Context; options?: ModelCallOptions }[] = [];
  const raw: SubscriptionRuntime = {
    getModel(provider, id) {
      if (provider === source.provider && id === source.id) return configured ?? undefined;
      if (provider === target.provider && id === target.id) return paidTarget ?? undefined;
      return catalog.getModel(provider, id ?? '');
    },
    getModels: () => [...catalog.getModels()],
    isUsingSubscription: () => ready,
    async getAuth() {
      counts.auth++;
      return ready ? { source: 'OAuth', auth: { apiKey: 'offline-primary-token' } } : undefined;
    },
    async refresh() {
      counts.refresh++;
      throw new Error('No refresh in offline proof.');
    },
    async login() {
      throw new Error('No login in offline proof.');
    },
    async logout() {
      throw new Error('No logout in offline proof.');
    },
    streamSimple(model, context, options) {
      dispatches.push({ model, context, options });
      const message: AssistantMessage = {
        role: 'assistant',
        api: model.api,
        provider: model.provider,
        model: model.id,
        content: [{ type: 'text', text: response }],
        stopReason,
        timestamp: 0,
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      };
      if (stopReason === 'error') message.errorMessage = 'offline failure';
      const stream = createAssistantMessageEventStream();
      queueMicrotask(() => {
        if (stopReason === 'error') stream.push({ type: 'error', reason: 'error', error: message });
        else stream.push({ type: 'done', reason: 'stop', message });
        stream.end(message);
      });
      return stream;
    },
  };
  const dependencies = {
    async createPaidRuntime(options: { allowModelNetwork?: boolean; refreshOnCreate?: boolean }) {
      counts.paid++;
      assert.equal(options.allowModelNetwork, false);
      assert.equal(options.refreshOnCreate, false);
      return raw;
    },
    async createPrimaryRuntime() {
      counts.primary++;
      return raw;
    },
    publicModels: {
      getModel(provider: string, id: string | null | undefined) {
        return provider === source.provider && id === source.id
          ? (publicSource ?? undefined)
          : catalog.getModel(provider, id ?? '');
      },
    },
    async listOpenRouter(key: string) {
      counts.list++;
      assert.equal(key, selection.apiKey);
      return listed;
    },
  };
  return { raw, dependencies, counts, dispatches };
}

test('paid replay selects public metadata without source OAuth and keeps original request hashes', async () => {
  const network = blockNetwork();
  try {
    const context: Context = {
      systemPrompt: 'Offline contract proof',
      messages: [{ role: 'user', content: 'Use the same model.', timestamp: 0 }],
      tools: [],
    };
    const options: ModelCallOptions = { reasoning: 'high', maxTokens: 50_000, temperature: 0.2 };
    assert.deepEqual(choice, prior);
    const absent = fixture();
    assert.deepEqual(
      await subscriptionChoices(absent.raw),
      [],
      'the old source-selection prerequisite rejects this state',
    );
    const missingPrimary = fixture();
    await assert.rejects(
      recordingTransport({ ...selection, via: null, apiKey: null }, missingPrimary.dependencies),
      /not available to this sign-in/,
    );
    assert.equal(missingPrimary.dispatches.length, 0);
    const primary = fixture({ ready: true });
    const signedIn = await recordingTransport(
      { ...selection, via: null, apiKey: null },
      primary.dependencies,
    );
    assert.deepEqual(signedIn.modelChoice, prior);
    assert.equal(primary.counts.primary, 1);
    assert.ok(primary.counts.auth > 0);
    const original = recordingModels(signedIn.models, { caseId: 'offline-primary' });
    await original.models.streamSimple(source, context, options).result();
    assert.equal(primary.dispatches[0]!.model, source);
    for (const ready of [false, true]) {
      const state = fixture({ ready });
      const transport = await recordingTransport(selection, state.dependencies);
      assert.deepEqual(transport.modelChoice, prior);
      assert.equal(transport.via, 'openrouter/openai/gpt-6.1-sol');
      assert.deepEqual(
        normalizeRequest(source, context, options),
        normalizeRequest(primary.dispatches[0]!.model, context, options),
      );
      const recorder = recordingModels(transport.models, {
        caseId: 'offline-paid',
        secrets: [selection.apiKey],
      });
      const metadata = {
        model: transport.modelChoice,
        via: transport.via,
        sheet: 'offline',
        recordedAt: 'offline',
      };
      const stream = recorder.models.streamSimple(source, context, options);
      assert.throws(() => recorder.cassette(metadata), /never finished/);
      await stream.result();
      assert.deepEqual(recorder.entries[0]!.parts, original.entries[0]!.parts);
      assert.equal(recorder.entries[0]!.digest, original.entries[0]!.digest);
      assert.equal(recorder.entries[0]!.parts.model, priorCassette.calls[0]!.parts.model);
      assert.equal(recorder.cassette(metadata).calls[0]!.model, `${source.provider}/${source.id}`);
      assert.deepEqual(state.counts, { paid: 1, primary: 0, auth: 0, refresh: 0, list: 1 });
      assert.equal(state.dispatches.length, 1);
      assert.equal(state.dispatches[0]!.model, target);
      assert.equal(state.dispatches[0]!.context, context);
      assert.deepEqual(state.dispatches[0]!.options, {
        ...options,
        apiKey: selection.apiKey,
        maxTokens: 32_000,
      });
      await transport.models.streamSimple(source, context, { ...options, maxTokens: 123 }).result();
      assert.equal(state.dispatches[1]!.options?.maxTokens, 123);
    }
    for (const [response, stopReason, pattern] of [
      [selection.apiKey, 'stop', /secret value/],
      ['offline failure', 'error', /model call failed/],
    ] as const) {
      const state = fixture({ response, stopReason });
      const transport = await recordingTransport(selection, state.dependencies);
      const recorder = recordingModels(transport.models, {
        caseId: 'offline-guard',
        secrets: [selection.apiKey],
      });
      await recorder.models.streamSimple(source, context, options).result();
      assert.throws(
        () =>
          recorder.cassette({
            model: transport.modelChoice,
            sheet: 'offline',
            recordedAt: 'offline',
          }),
        pattern,
      );
    }
    const codex = fixture();
    const codexTransport = await recordingTransport(
      { ...selection, provider: 'openai-codex' },
      codex.dependencies,
    );
    assert.deepEqual(codexTransport.modelChoice, { ...choice, provider: 'openai-codex' });
    const codexSource = requiredModel('openai-codex', source.id);
    await codexTransport.models.streamSimple(codexSource, context, options).result();
    assert.equal(codex.dispatches[0]!.model, target);
    assert.deepEqual(codex.counts, { paid: 1, primary: 0, auth: 0, refresh: 0, list: 1 });
    assert.deepEqual(network.attempts, []);
  } finally {
    network.restore();
  }
});

test('paid replay rejects missing credentials and unverified model routes before dispatch', async () => {
  const network = blockNetwork();
  try {
    for (const [name, state, request, pattern] of [
      ['key', fixture(), { ...selection, apiKey: null }, /needs your account key/],
      ['public source', fixture({ publicSource: null }), selection, /No exact public source/],
      ['configured source', fixture({ configured: null }), selection, /source contract differs/],
      [
        'source drift',
        fixture({ configured: { ...source, contextWindow: source.contextWindow + 1 } }),
        selection,
        /source contract differs/,
      ],
      [
        'source API drift',
        fixture({ configured: { ...source, api: 'openai-completions' } }),
        selection,
        /source contract differs/,
      ],
      [
        'canonical',
        fixture({ listed: [{ ...twin, canonical_slug: 'openai/another-model' }] }),
        selection,
        /no confirmed twin/,
      ],
      [
        'display name',
        fixture({ listed: [{ ...twin, name: 'OpenAI: Another model' }] }),
        selection,
        /no confirmed twin/,
      ],
      [
        'blank name',
        fixture({ listed: [{ ...twin, name: ' ' }] }),
        selection,
        /without a display name/,
      ],
      [
        'missing name',
        fixture({ listed: [{ id: twin.id, canonical_slug: twin.id }] }),
        selection,
        /without a display name/,
      ],
      [
        'blank prefixed name',
        fixture({ listed: [{ ...twin, name: 'OpenAI: ' }] }),
        selection,
        /without a display name/,
      ],
      ['ambiguous', fixture({ listed: [twin, twin] }), selection, /no confirmed twin/],
      ['target lookup', fixture({ paidTarget: null }), selection, /no confirmed twin/],
      [
        'target identity',
        fixture({ paidTarget: { ...target, provider: 'openai' } }),
        selection,
        /no confirmed twin/,
      ],
      ['unsupported route', fixture(), { ...selection, via: 'other' }, /takes only openrouter/],
    ] as const) {
      await assert.rejects(recordingTransport(request, state.dependencies), pattern, name);
      assert.equal(state.dispatches.length, 0, name);
      assert.equal(state.counts.auth, 0, name);
      assert.equal(state.counts.refresh, 0, name);
      assert.equal(state.counts.primary, 0, name);
      if (name === 'key' || name === 'unsupported route') assert.equal(state.counts.paid, 0, name);
    }
    assert.deepEqual(network.attempts, []);
  } finally {
    network.restore();
  }
});
