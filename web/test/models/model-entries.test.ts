import { describe, expect, it } from 'vitest';
import type { Model } from '@/data';
import { priceInfo } from '@/data/model-choices';
import { modelEntries } from '@/models/model-entries';

const model = (fields: Partial<Model> & Pick<Model, 'provider' | 'id' | 'name'>): Model => ({
  payPerUse: false,
  lab: null,
  tier: null,
  price: null,
  overCap: false,
  intelligence: null,
  tokensPerSecond: null,
  contextWindow: null,
  needsSignIn: false,
  custom: false,
  group: null,
  orchestratorBlockReason: null,
  ...fields,
});

describe('what a model costs', () => {
  it('shows a paid model’s real price, Price unknown instead of $0 when half is missing, and no number for a plan model', () => {
    expect(
      priceInfo({ payPerUse: true, price: { input: 0.0025, output: 0.8, cacheRead: 0.02 } }),
    ).toEqual({ kind: 'paid', input: '$0.0025', output: '$0.80', cacheRead: '$0.02' });
    for (const price of [null, { input: 0.2, output: null }])
      expect(priceInfo({ payPerUse: true, price })).toEqual({ kind: 'unknown' });
    expect(priceInfo({ payPerUse: false, price: { input: 5, output: 9 } })).toEqual({
      kind: 'included',
    });
  });
});

describe('orchestrator model eligibility', () => {
  it('disables small or low-intelligence models only when orchestrator mode is set', () => {
    const models = [
      model({
        provider: 'openai',
        id: 'gpt-6.2-sol',
        name: 'GPT-6.2 Sol',
        orchestratorEligible: true,
      }),
      model({
        provider: 'openai',
        id: 'gpt-6-luna',
        name: 'GPT-6 Luna',
        tier: 'fast',
        orchestratorEligible: false,
        orchestratorBlockReason:
          'Fast small models are for background jobs, helpers, or fallback, not the main orchestrator.',
      }),
    ];
    const orchestrator = modelEntries(models, { orchestrator: true });
    expect(orchestrator.find((entry) => entry.ref.model === 'gpt-6.2-sol')?.disabled).toBeNull();
    expect(orchestrator.find((entry) => entry.ref.model === 'gpt-6-luna')?.disabled).toBe(
      'Fast small models are for background jobs, helpers, or fallback, not the main orchestrator.',
    );

    const background = modelEntries(models);
    expect(background.find((entry) => entry.ref.model === 'gpt-6-luna')?.disabled).toBeNull();
  });
});
