import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ORCHESTRATOR_MIN_INTELLIGENCE,
  assertOrchestratorModel,
  modelTier,
  orchestratorEligibility,
  strongDefault,
  strongFirst,
} from '../../server/models/index.ts';
import { OPENAI } from '../support/model-ids.fixture.ts';

test('subscription models take the tier of their curated family; measured tiers stay as given', () => {
  assert.equal(modelTier({ provider: 'openai', id: 'gpt-6.1-sol' }), 'strongest');
  assert.equal(modelTier({ provider: 'openai', id: 'gpt-6-luna' }), 'fast');
  assert.equal(modelTier({ provider: 'openai', id: 'o3' }), null);
  assert.equal(modelTier({ provider: 'openrouter', id: 'openai/gpt-6.1-sol', tier: null }), null);
  assert.equal(modelTier({ provider: 'custom:gateway', id: 'gpt-6.1-sol' }), null);
});

test('strong models come first and the rest keep their order', () => {
  const list = ['gpt-6-luna', 'o3', 'gpt-6.1-sol', 'gpt-5.5', 'gpt-6-sol'].map((id) => ({
    provider: 'openai',
    id,
  }));
  assert.deepEqual(
    strongFirst(list).map((m) => m.id),
    ['gpt-6.1-sol', 'gpt-6-sol', 'gpt-6-luna', 'o3', 'gpt-5.5'],
  );
});

test('the built-in new-bot model is the newest strong subscription model', () => {
  const choices = OPENAI.map((id) => ({ provider: 'openai', id }));
  assert.equal(strongDefault(choices)?.id, 'gpt-6.1-sol');
  assert.equal(
    strongDefault([
      { provider: 'openai-codex', id: 'gpt-5.6-luna' },
      { provider: 'openai-codex', id: 'gpt-6.2-sol' },
    ])?.id,
    'gpt-6.2-sol',
  );
  assert.equal(strongDefault([{ provider: 'openai', id: 'gpt-6-luna' }]), undefined);
});

test('orchestratorEligibility blocks small, fast, and below-threshold models while allowing strong orchestrators', () => {
  for (const allowed of [
    { provider: 'openai', id: 'gpt-6.2-sol' },
    { provider: 'openai', id: 'gpt-6.3-astra' },
    {
      provider: 'openrouter',
      id: 'anthropic/claude-sonnet-5.5',
      tier: 'strongest' as const,
      intelligence: 68,
    },
    {
      provider: 'openrouter',
      id: 'google/gemini-4-neon',
      tier: 'strongest' as const,
      intelligence: 71,
    },
    { provider: 'openrouter', id: 'x-ai/grok-4.7', intelligence: 66 },
    { provider: 'custom-gw', id: 'openrouter/deepseek/deepseek-v4.1-flash-1214' },
    { provider: 'custom-ollama', id: 'qwen3-coder:30b' },
  ]) {
    const res = orchestratorEligibility(allowed);
    assert.equal(res.eligible, true, `${allowed.provider}/${allowed.id} should be eligible`);
    assert.doesNotThrow(() => assertOrchestratorModel(allowed));
  }

  for (const blocked of [
    { provider: 'openai', id: 'gpt-6-luna' },
    { provider: 'openai', id: 'gpt-4.1-mini' },
    { provider: 'openai', id: 'gpt-5-nano' },
    {
      provider: 'openrouter',
      id: 'anthropic/claude-haiku-5.5',
      tier: 'fast' as const,
      intelligence: 58,
    },
    { provider: 'openrouter', id: 'google/gemini-3.8-flash' },
    {
      provider: 'openrouter',
      id: 'custom/weak-model',
      intelligence: ORCHESTRATOR_MIN_INTELLIGENCE - 1,
    },
    { provider: 'custom-ollama', id: 'qwen2.5-coder:1.5b' },
    { provider: 'custom-ollama', id: 'gemma3:12b' },
  ]) {
    const res = orchestratorEligibility(blocked);
    assert.equal(res.eligible, false, `${blocked.provider}/${blocked.id} should be blocked`);
    assert.ok(res.reason);
    assert.equal(
      orchestratorEligibility({ provider: 'openrouter', id: 'x-ai/grok-4.7', tier: 'fast' })
        .eligible,
      true,
      'flagship Grok stays eligible even when OpenRouter tags it fast',
    );
    assert.equal(
      orchestratorEligibility({ provider: 'openrouter', id: 'x-ai/grok-4.7-fast', tier: 'fast' })
        .eligible,
      false,
    );
    assert.throws(() => assertOrchestratorModel(blocked), /orchestrator|Small|Fast/);
  }
});
