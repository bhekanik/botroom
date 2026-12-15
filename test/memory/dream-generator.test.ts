import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store/store.ts';
import { Knowledge } from '../../server/memory/knowledge.ts';
import { Dream, createDreamGenerator } from '../../server/memory/dream.ts';
import type { TestContext } from 'node:test';
import type { Context } from '@earendil-works/pi-ai';
import type { ModelCallOptions, ModelRef, UtilityModels } from '../../server/models/index.ts';

type Ref = { provider: string; id: string };
type Reply = (model: Ref) => {
  stopReason: string | undefined;
  content: never[];
  errorMessage: string;
};

const catalog = [
  { provider: 'openai', id: 'gpt-4.1-mini' },
  { provider: 'openai', id: 'gpt-6-luna' },
  { provider: 'openai', id: 'gpt-6-astra' },
];
const valid =
  '{"notes":[{"title":"Cedar planters","body":"The planters are terracotta.","sources":[0]}],"reason":"Saved explicit private learning."}';
const sentinel = 'api_key=sk-SYNTHETICERRORONLY123456789';
function models(reply?: Reply) {
  const calls: { model: Ref; context: Context; options: ModelCallOptions }[] = [];
  return {
    calls,
    getModel: (provider: string, id: string) =>
      catalog.some((c) => c.provider === provider && c.id === id) ? { provider, id } : null,
    streamSimple: (model: Ref, context: Context, options: ModelCallOptions) => {
      calls.push({ model, context, options });
      return {
        result: async () =>
          reply
            ? reply(model)
            : model.id === 'gpt-4.1-mini'
              ? { stopReason: 'error', content: [], errorMessage: sentinel }
              : { stopReason: 'stop', content: [{ type: 'text', text: valid }] },
      };
    },
  };
}
function fixture(t: TestContext, reply?: Reply) {
  const directory = mkdtempSync(join(tmpdir(), 'botroom-u6-generator-')),
    store = new Store(join(directory, 'app.sqlite'));
  const bot = store.createBot({
    name: 'A',
    instructions: 'Private',
    provider: 'openai',
    model: 'gpt-6-luna',
  });
  store.addChat('a', bot.id, 'Cedar');
  const knowledge = new Knowledge(store, join(directory, 'knowledge')),
    choice: Partial<ModelRef> = {};
  const provider = models(reply),
    generate = createDreamGenerator(
      provider as unknown as UtilityModels,
      () => catalog,
      () => choice,
    );
  const dream = new Dream(store, knowledge, {
    generate,
    entries: async () => ({
      items: [{ id: 1, model: [{ role: 'user', content: 'The planters are terracotta.' }] }],
    }),
  });
  t.after(async () => {
    await dream.close();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return { store, bot, knowledge, choice, provider, dream };
}

test('a dream calls only the utility model the person chose, and fails rather than switch when it is unavailable', async (t) => {
  for (const [model, status] of [
    ['gpt-6-luna', 'completed'],
    ['gpt-4.1-mini', 'partial'],
    ['missing-model', 'partial'],
  ] as const) {
    const f = fixture(t);
    Object.assign(f.choice, { provider: 'openai', model });
    const done = await f.dream.wait(f.dream.start({ chatId: 'a', requestId: model }).id);
    assert.equal(done!.status, status, model);
    assert.ok(
      f.provider.calls.every((call) => call.model.id === model),
      `${model}: no other model was tried`,
    );
  }
});

test('a provider error and a thrown payload persist fixed safe diagnostics only', async (t) => {
  for (const [kind, category] of [
    ['error', 'provider_error'],
    ['throw', 'provider_error'],
  ]) {
    const f = fixture(t, () => {
      if (kind === 'throw')
        throw Object.assign(new Error(sentinel), {
          phase: sentinel,
          category: sentinel,
          body: sentinel,
        });
      return { stopReason: kind, content: [], errorMessage: sentinel };
    });
    const done = await f.dream.wait(f.dream.start({ chatId: 'a', requestId: kind }).id);
    assert.equal(done!.status, 'partial');
    assert.deepEqual(done!.report.failure, { phase: 'inference', category });
    assert.equal(done!.proposal, null);
    assert.equal(f.provider.calls.length, 1);
    assert.doesNotMatch(JSON.stringify(done), /SYNTHETICERRORONLY|validated effects are retained/);
    assert.match(done!.report.notice!, /No validated proposal/);
    assert.equal(f.knowledge.search(f.bot.id).length, 0);
  }
});
