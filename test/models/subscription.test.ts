import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { randomUUID } from 'node:crypto';
import { createRuntime } from '../../server/runtime/compose.ts';
import { openAISubscriptionModelFromEntry } from '../../server/models/subscription-live-models.ts';
import type { AssistantMessage } from '@earendil-works/pi-ai';

test('subscription refresh enables bot reasoning without restarting and keeps login URLs outside bot state', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-auth-refresh-'));
  const models = createModels() as ReturnType<typeof createModels> & {
    isUsingSubscription: () => boolean;
  };
  models.setProvider(openaiProvider());
  let connected = false;
  models.isUsingSubscription = () => connected;
  models.getAuth = async () => ({ source: 'OAuth', auth: { apiKey: 'SENTINEL_TOKEN' } });
  const runtime = await createRuntime(dir, { models });
  t.after(async () => {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  assert.equal(runtime.models.length, 0);
  assert.throws(
    () => runtime.createBot({ name: 'Not connected' }),
    /Choose a subscription-backed model, or add an OpenRouter key or custom provider in Settings/,
  );
  connected = true;
  await runtime.subscriptions.refresh('owner');
  assert.ok(runtime.models.length > 0);
  assert.equal(runtime.preferred!.provider, 'openai');
  const bot = runtime.createBot({ name: 'Subscription bot' });
  const chat = await runtime.createChat(bot.id);
  assert.equal(bot.provider, 'openai');
  const snapshot = await runtime.snapshot(chat.id);
  assert.equal((snapshot as { subscriptions?: unknown }).subscriptions, undefined);
  assert.doesNotMatch(
    JSON.stringify(snapshot),
    /SENTINEL_TOKEN|auth.openai.com|subscription_installation|deviceId/,
  );
  connected = false;
  await runtime.subscriptions.refresh('owner');
  assert.equal(runtime.models.length, 0);
  assert.throws(() => runtime.createBot({ name: 'No paid fallback' }), /subscription-backed/);
});

test('ChatGPT subscription discovers newly released OpenAI models live, runs them, survives offline restart, and refreshes when stale', async (t) => {
  const hidden = openAISubscriptionModelFromEntry({
    slug: 'gpt-reserve',
    display_name: 'GPT-Reserve',
    visibility: 'hide',
    supported_in_api: true,
    context_window: 272000,
  });
  assert.equal(hidden, null);
  const daybreak = openAISubscriptionModelFromEntry({
    slug: 'gpt-daybreak-blue-latest',
    display_name: 'Daybreak Blue',
    visibility: 'list',
    supported_in_api: true,
    context_window: 272000,
  });
  assert.equal(daybreak, null);

  const sol992Entry = {
    slug: 'gpt-99.2-sol',
    display_name: 'GPT-99.2-Sol',
    visibility: 'list',
    supported_in_api: true,
    context_window: 500000,
    input_modalities: ['text', 'image'],
    supported_reasoning_levels: [
      { effort: 'low' },
      { effort: 'medium' },
      { effort: 'high' },
      { effort: 'xhigh' },
      { effort: 'max' },
    ],
    supports_reasoning_effort_updates: true,
  };
  const sol993Entry = {
    ...sol992Entry,
    slug: 'gpt-99.3-sol',
    display_name: 'GPT-99.3-Sol',
  };

  const dir = await mkdtemp(join(tmpdir(), 'botroom-live-sub-'));
  t.after(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const makeModels = (seen: string[]) => {
    const m = createModels() as ReturnType<typeof createModels> & {
      isUsingSubscription: (provider: string) => boolean;
    };
    m.setProvider(openaiProvider());
    m.isUsingSubscription = (provider: string) => provider === 'openai';
    m.getAuth = async () => ({ source: 'OAuth', auth: { apiKey: 'oauth-access-token' } });
    m.streamSimple = (model) => {
      seen.push(`${model.provider}/${model.id}`);
      const stream = createAssistantMessageEventStream();
      const message: AssistantMessage = {
        role: 'assistant',
        api: model.api,
        provider: model.provider,
        model: model.id,
        content: [{ type: 'text', text: 'Answered.' }],
        stopReason: 'stop',
        timestamp: Date.now(),
        usage: {
          input: 10,
          output: 5,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 15,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      };
      queueMicrotask(() => {
        stream.push({ type: 'start', partial: message });
        stream.push({ type: 'done', reason: 'stop', message });
        stream.end(message);
      });
      return stream;
    };
    return m;
  };

  let feed = [sol992Entry];
  let fetchCount = 0;
  let now = Date.UTC(2026, 11, 8, 12);
  const seen: string[] = [];
  const models = makeModels(seen);
  assert.equal(models.getModel('openai', 'gpt-99.2-sol'), undefined);

  const runtime = await createRuntime(dir, {
    models,
    clock: () => now,
    subscriptionFetch: async (url, init) => {
      fetchCount++;
      assert.equal(String(url), 'https://api.openai.com/v1/models');
      assert.equal(
        (init?.headers as Record<string, string>)?.authorization,
        'Bearer oauth-access-token',
      );
      return Response.json({ models: feed });
    },
  });

  assert.equal(fetchCount, 1);
  assert.equal(runtime.preferred?.id, 'gpt-99.2-sol');
  const listed = runtime.models.find((m) => m.provider === 'openai' && m.id === 'gpt-99.2-sol');
  assert.ok(listed);
  assert.equal(listed.name, 'GPT-99.2 Sol');
  assert.equal(listed.contextWindow, 500000);

  const bot = runtime.createBot({
    name: 'Live Sub Bot',
    provider: 'openai',
    model: 'gpt-99.2-sol',
  });
  const chat = await runtime.createChat(bot.id);
  await (
    await runtime.submit(chat.id, 'hello', randomUUID(), null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    })
  ).wait(ctx);
  assert.deepEqual(seen, ['openai/gpt-99.2-sol']);

  await runtime.subscriptions.refreshIfStale('owner');
  assert.equal(fetchCount, 1, 'within TTL, no extra network call');

  feed = [sol993Entry, sol992Entry];
  now += 3600_000;
  await runtime.subscriptions.refreshIfStale('owner');
  assert.equal(fetchCount, 2, 'after TTL, refreshes automatically');
  assert.ok(
    runtime.models.some((m) => m.provider === 'openai' && m.id === 'gpt-99.3-sol'),
    'newly released gpt-99.3-sol appears automatically',
  );
  await runtime.close();

  const offlineSeen: string[] = [];
  const restarted = await createRuntime(dir, {
    models: makeModels(offlineSeen),
    subscriptionFetch: async () => {
      throw new Error('offline');
    },
  });
  t.after(async () => {
    await restarted.close();
  });
  assert.ok(
    restarted.models.some((m) => m.provider === 'openai' && m.id === 'gpt-99.2-sol'),
    'cached live model stays available after offline restart',
  );
  await (
    await restarted.submit(chat.id, 'still works', randomUUID(), null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    })
  ).wait(ctx);
  assert.deepEqual(offlineSeen, ['openai/gpt-99.2-sol']);
});
