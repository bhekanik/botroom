import { snapshot } from './harness';

import { newBotModel } from '@/app/create-bot';

const SUB = { provider: 'openai', id: 'gpt-5.5', name: 'GPT-5.5' };
const PAID = { provider: 'openrouter', id: 'x-ai/grok', name: 'Grok', payPerUse: true };

test('a new bot uses a working subscription first, and falls back to pay-per-use only as the person’s own paid model', () => {
  expect(newBotModel(snapshot({ models: [SUB, PAID] }))).toMatchObject({
    noModels: false,
    ownModel: false,
    preferred: { id: 'gpt-5.5' },
  });
  expect(
    newBotModel(snapshot({ models: [{ ...SUB, needsSignIn: true }, PAID], preferred: { ...SUB } })),
  ).toMatchObject({ noModels: false, ownModel: true, preferred: { id: 'x-ai/grok' } });
  expect(
    newBotModel(snapshot({ models: [{ ...SUB, needsSignIn: true }], preferred: { ...SUB } })),
  ).toMatchObject({ noModels: true });
});
