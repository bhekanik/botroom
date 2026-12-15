import { test } from 'node:test';
import assert from 'node:assert/strict';
import { modelTier, strongDefault, strongFirst } from '../../server/models/index.ts';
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
  assert.equal(strongDefault([{ provider: 'openai', id: 'gpt-6-luna' }]), undefined);
});
