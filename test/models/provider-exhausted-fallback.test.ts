import test from 'node:test';
import assert from 'node:assert/strict';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import type { AssistantMessage, Context } from '@earendil-works/pi-ai';
import { createMeteredRouting } from '../../server/models/metered-routing.ts';
import { classifyModelFailure, isProviderExhausted } from '../../server/models/model-failure.ts';
import type { ModelRef, PiModel } from '../../server/models/model-ref.ts';
import { fake } from '../support/fake.ts';

function errorStream(ref: ModelRef, errorMessage: string) {
  const stream = createAssistantMessageEventStream();
  const message = fake<AssistantMessage>({
    role: 'assistant',
    api: 'openai-completions',
    provider: ref.provider,
    model: ref.model,
    content: [],
    stopReason: 'error',
    errorMessage,
    timestamp: Date.now(),
  });
  queueMicrotask(() => {
    stream.push({ type: 'error', reason: 'error', error: message });
    stream.end(message);
  });
  return stream;
}

function okStream(ref: ModelRef, text: string) {
  const stream = createAssistantMessageEventStream();
  const message = fake<AssistantMessage>({
    role: 'assistant',
    api: 'openai-completions',
    provider: ref.provider,
    model: ref.model,
    content: [{ type: 'text', text }],
    stopReason: 'stop',
    timestamp: Date.now(),
  });
  queueMicrotask(() => {
    stream.push({ type: 'done', reason: 'stop', message });
    stream.end(message);
  });
  return stream;
}

test('isProviderExhausted detects OpenRouter key limits and credits exhaustion', () => {
  const keyLimit = {
    stopReason: 'error' as const,
    errorMessage:
      '403 {"error":{"message":"Key limit exceeded (total limit)."},"metadata":{"limit_source":"openrouter_key_limit","scope":"key_limit"}}',
  };
  assert.equal(isProviderExhausted(keyLimit, classifyModelFailure(keyLimit)), true);

  const transient = {
    stopReason: 'error' as const,
    errorMessage: '503 provider overloaded',
  };
  assert.equal(isProviderExhausted(transient, classifyModelFailure(transient)), false);
});

test('metered routing skips remaining models on an exhausted provider and reaches a healthy custom fallback in one turn', async () => {
  const startedModels: string[] = [];
  const recorded: { provider: string; model: string; outcome: string; failure?: string | null }[] =
    [];
  const chain: ModelRef[] = [
    { provider: 'openrouter', model: 'openai/gpt-6-luna' },
    { provider: 'openrouter', model: 'anthropic/claude-sonnet-5.5' },
    { provider: 'openrouter', model: 'x-ai/grok-4.7' },
    { provider: 'custom-c367cac6b5', model: 'kimi-k3:cloud' },
  ];
  const routed = createMeteredRouting({
    fallback: {
      chain: () => chain,
      routes: async () => [{ provider: 'openrouter', model: 'openai/gpt-6.2-sol' }],
      resolve: (_account, ref) => ({
        model: fake<PiModel>({
          provider: ref.provider,
          id: ref.model,
          api: 'openai-completions',
        }),
      }),
      name: (_account, ref) => `${ref.provider}/${ref.model}`,
      changed: () => {},
      ledger: {
        attempts: () => [],
        record: (_runId, entry) => {
          recorded.push(entry);
          return recorded.length;
        },
      },
    },
    start: (_who, candidate) => {
      const ref = { provider: candidate.provider, model: candidate.id };
      startedModels.push(`${ref.provider}/${ref.model}`);
      if (ref.provider === 'openai') {
        return {
          model: candidate,
          via: 'self',
          stream: errorStream(ref, 'usage limit reached for subscription'),
        };
      }
      if (ref.provider === 'openrouter') {
        return {
          model: candidate,
          via: 'self',
          stream: errorStream(
            ref,
            '403 {"error":{"message":"Key limit exceeded (total limit)."},"metadata":{"limit_source":"openrouter_key_limit","scope":"key_limit","remedy_hint":"usage limit"}}',
          ),
        };
      }
      return {
        model: candidate,
        via: 'self',
        stream: okStream(ref, 'Morning brief sent'),
      };
    },
    started: () => {},
    record: () => {},
  });

  const primary = fake<PiModel>({
    provider: 'openai',
    id: 'gpt-6.2-sol',
    api: 'openai-completions',
  });
  const stream = routed(
    { account: 'owner', botId: 'bot-pa', chatId: 'chat-1', runId: 'run-1' },
    primary,
    fake<Context>({ messages: [] }),
    {},
    'conversation',
  );
  const answer = await stream.result();
  assert.equal(answer.stopReason, 'stop');
  assert.equal(answer.provider, 'custom-c367cac6b5');
  assert.equal(answer.model, 'kimi-k3:cloud');
  assert.deepEqual(startedModels, [
    'openai/gpt-6.2-sol',
    'openrouter/openai/gpt-6.2-sol',
    'custom-c367cac6b5/kimi-k3:cloud',
  ]);
  assert.deepEqual(
    recorded.filter((r) => r.outcome === 'skipped' && r.failure === 'quota').map((r) => r.model),
    ['openai/gpt-6-luna', 'anthropic/claude-sonnet-5.5', 'x-ai/grok-4.7'],
  );
});
