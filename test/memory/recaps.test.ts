import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { RECAP_SYSTEM_PROMPT, cleanRecap, recapExcerpt } from '../../server/memory/recaps.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { AssistantMessage } from '@earendil-works/pi-ai';

import type { RuntimeOptions } from '../../server/runtime/compose.ts';

type Recorded = {
  account: string | null;
  provider: string;
  model: string;
  system: { sections?: Record<string, string | null> } | null;
  prompt: string | null;
};
type Choice = NonNullable<RuntimeOptions['modelChoices']>[number];
type RecapGenerate = NonNullable<RuntimeOptions['recapGenerate']>;
type OpenOptions = {
  recapGenerate?: RecapGenerate | null;
  recapTimeoutMs?: number;
  modelChoices?: Choice[];
  subscriptionAccount?: RuntimeOptions['subscriptionAccount'];
};
type Base = Awaited<ReturnType<typeof open>>;

const B = 'account:b-account';

function scripted(requests: Recorded[], account: string | null = null) {
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (model, context) => {
    requests.push({
      account,
      provider: model.provider,
      model: model.id,
      system: context.messages?.[0]?.role === 'system' ? context.messages[0] : null,
      prompt: context.systemPrompt ?? null,
    });
    const recap = context.systemPrompt === RECAP_SYSTEM_PROMPT;
    const message: AssistantMessage = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: [
        { type: 'text', text: recap ? 'They asked for a scripted recap. It was done.' : 'Okay.' },
      ],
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
    const stream = createAssistantMessageEventStream();
    queueMicrotask(() => {
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: 'stop', message });
      stream.end(message);
    });
    return stream;
  };
  return models;
}

async function open({
  recapGenerate,
  recapTimeoutMs,
  modelChoices = [fake<Choice>({ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' })],
  subscriptionAccount,
}: OpenOptions = {}) {
  const requests: Recorded[] = [],
    recapped: string[] = [],
    state: { generate: RecapGenerate | null; fallback: RecapGenerate | null } = {
      generate: null,
      fallback: null,
    };
  const dir = await mkdtemp(join(tmpdir(), 'botroom-recaps-'));
  state.generate =
    recapGenerate ??
    (async ({ excerpt, cost }) => {
      recapped.push(cost.chatId);
      return `They worked on ${/Person: (\w+)/.exec(excerpt)?.[1] ?? 'something'}. It was done; nothing is open.`;
    });
  state.fallback = state.generate;
  const options: RuntimeOptions = {
    models: scripted(requests),
    modelChoices,
    dreamGenerate: async () => '{"notes":[],"reason":"nothing new"}',
  };
  if (recapGenerate !== null) options.recapGenerate = (args) => state.generate!(args);
  if (recapTimeoutMs) options.recapTimeoutMs = recapTimeoutMs;
  if (subscriptionAccount) options.subscriptionAccount = subscriptionAccount;
  const runtime = await createRuntime(dir, options);
  return {
    runtime,
    requests,
    recapped,
    state,
    close: async () => {
      await runtime.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
let sharedBase: Promise<Base> | null = null,
  botCount = 0;
after(async () => {
  if (sharedBase) await (await sharedBase).close();
});
async function household(
  t: TestContext,
  { own = false, ...options }: OpenOptions & { own?: boolean } = {},
) {
  let base: Base;
  if (own) {
    base = await open(options);
    t.after(base.close);
  } else {
    base = await (sharedBase ??= open());
    base.requests.length = 0;
    base.recapped.length = 0;
    base.state.generate = options.recapGenerate ?? base.state.fallback;
    t.after(() => {
      base.state.generate = base.state.fallback;
    });
  }
  const { runtime, requests, recapped } = base;
  const chef = runtime.createBot(
    { name: `Chef${++botCount}`, instructions: 'Meal plans.' },
    'owner',
  );
  const ask = async (chatId: string, text: string, account = 'owner') =>
    (
      await runtime.submit(chatId, text, randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account,
      })
    ).wait(ctx);
  const chat = async (
    words: string,
    { bot = chef, account = 'owner' }: { bot?: { id: string }; account?: string } = {},
  ) => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    const c = await runtime.createChat(bot.id, words, null, account);
    await ask(c.id, words, account);
    return c.id;
  };
  const brief = (request: Recorded | undefined) => request?.system?.sections?.recent_work ?? null;
  const briefOf = () => requests.map(brief).find(Boolean) ?? null;
  return { runtime, requests, recapped, chef, ask, chat, brief, briefOf };
}

test('another account’s, another bot’s and a delegated chat are never included', async (t) => {
  const h = await household(t);
  const other = h.runtime.createBot({ name: 'Gardener', instructions: 'Plants.' }, 'owner');
  const theirs = h.runtime.createBot({ name: 'Tutor', instructions: 'Maths.' }, B);
  const mine = await h.chat('Mine plan');
  const gardener = await h.chat('Gardener plan', { bot: other });
  const bChat = await h.chat('Tutor plan', { bot: theirs, account: B });
  h.runtime.privacy.share({
    subject: 'bot',
    id: h.chef.id,
    person: B,
    shared: true,
    actor: 'owner',
    actionId: randomUUID(),
  });
  const foreign = await h.chat('Foreign plan', { account: B });
  const child = await h.runtime.createChat(h.chef.id, 'Child plan', gardener, 'owner');
  await h.ask(child.id, 'Child plan');
  for (const id of [foreign, child.id])
    assert.equal(h.runtime.store.latestRun(id)!.status, 'completed');
  h.requests.length = 0;
  h.recapped.length = 0;
  await h.chat('Fresh plan');
  const block = h.briefOf()!;
  assert.ok(block.includes('Mine plan'));
  for (const words of ['Gardener', 'Tutor', 'Foreign', 'Child'])
    assert.ok(!block.includes(words), words);
  assert.deepEqual(
    h.recapped.filter((id) => [bChat, foreign, child.id].includes(id)),
    [],
  );
  h.requests.length = 0;
  await h.chat('Second tutor plan', { bot: theirs, account: B });
  assert.ok(h.briefOf()!.includes('Tutor plan'));
  assert.ok(!h.briefOf()!.includes('Mine plan'));
});

test('stored briefs withhold a note that was forgotten', async (t) => {
  const h = await household(t);
  const source = await h.chat('Private project');
  const note = h.runtime.knowledge.save(h.chef.id, {
    note: { title: 'Current project', body: 'The project is private.', type: 'project' },
  });
  const target = await h.chat('Another request');
  assert.ok(
    h.runtime.recaps.shown(target, 'owner')!.conversations.some((item) => item.chatId === source),
  );
  assert.equal(h.runtime.recaps.shown(target, 'owner')!.memories.length, 1);
  h.runtime.knowledge.retire(h.chef.id, { id: note.id, expectedRevision: note.revision });
  assert.equal(h.runtime.recaps.shown(target, 'owner')!.memories.length, 0);
});

test('recaps written on the spot stop at the timeout and the slow one is skipped', async (t) => {
  let slow = null;
  const h = await household(t, {
    own: true,
    recapTimeoutMs: 150,
    recapGenerate: async ({ excerpt, signal }) => {
      if (excerpt.includes('Slow'))
        return new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }),
        );
      return `They worked on ${/Person: (\w+)/.exec(excerpt)?.[1]}.`;
    },
  });
  await h.chat('Quick plan');
  slow = await h.chat('Slow plan');
  h.requests.length = 0;
  const prepare = h.runtime.recaps.prepare.bind(h.runtime.recaps);
  let briefMs: number | null = null;
  h.runtime.recaps.prepare = (...args) => {
    const started = performance.now();
    return prepare(...args).finally(() => {
      briefMs = performance.now() - started;
    });
  };
  await h.chat('Next plan');
  const block = h.briefOf()!;
  assert.ok(block.includes('Quick plan'), 'the finished one is used');
  assert.ok(!block.includes('Slow plan'), 'the unfinished one is skipped');
  assert.ok(
    briefMs !== null && briefMs < 10_000,
    `the brief waited ${Math.round(briefMs!)} ms for a recap past its 150 ms deadline`,
  );
  assert.equal(h.runtime.recaps.recap(slow), null, 'nothing half-written is stored');
});

test('recaps use each account’s actual Dreaming choice and sign-in, without the workspace catalog granting access', async (t) => {
  const calls: Recorded[] = [],
    signedIn = new Set(['owner', B]);
  const ownerModel = fake<Choice>({ provider: 'openai', id: 'gpt-4.1', name: 'Owner model' });
  const memberModel = fake<Choice>({
    provider: 'openai',
    id: 'gpt-4.1-mini',
    name: 'Member model',
  });
  const h = await household(t, {
    own: true,
    recapGenerate: null,
    modelChoices: [ownerModel, memberModel],
    subscriptionAccount: (account) => ({
      models: scripted(calls, account),
      choices: () =>
        signedIn.has(account) ? [account === 'owner' ? ownerModel : memberModel] : [],
    }),
  });
  await h.runtime.subscriptions.load(B);
  h.runtime.backgroundModels.set(
    'owner',
    'dream',
    { provider: ownerModel.provider, model: ownerModel.id },
    { expectedRevision: 0 },
  );
  h.runtime.backgroundModels.set(
    B,
    'dream',
    { provider: memberModel.provider, model: memberModel.id },
    { expectedRevision: 0 },
  );
  const tutor = h.runtime.createBot(
    {
      name: 'Tutor',
      instructions: 'Maths.',
      provider: memberModel.provider,
      model: memberModel.id,
    },
    B,
  );
  const mine = await h.chat('Owner project');
  const theirs = await h.chat('Member project', { bot: tutor, account: B });
  await h.runtime.recaps.refresh(mine);
  await h.runtime.recaps.refresh(theirs);
  const recapCalls = calls.filter((call) => call.prompt === RECAP_SYSTEM_PROMPT);
  assert.ok(recapCalls.some((call) => call.account === 'owner' && call.model === ownerModel.id));
  assert.ok(recapCalls.some((call) => call.account === B && call.model === memberModel.id));
  assert.ok(
    recapCalls.every(
      (call) => call.model === (call.account === 'owner' ? ownerModel.id : memberModel.id),
    ),
  );
  const charges = h.runtime.store.db
    .prepare("SELECT account,chatId,resource FROM cost_events WHERE kind='dreaming'")
    .all() as { account: string; chatId: string; resource: string }[];
  assert.ok(
    charges.some(
      (row) => row.account === B && row.chatId === theirs && row.resource.includes(memberModel.id),
    ),
  );
  assert.ok(
    charges.some((row) => row.account === 'owner' && row.chatId === mine),
    'a recap’s cost lands on the account whose chat it is',
  );
  assert.ok(
    !charges.some((row) => row.chatId === theirs && row.account !== B),
    'never billed to anyone else',
  );
  await h.ask(theirs, 'More member work', B);
  signedIn.delete(B);
  await h.runtime.subscriptions.refresh(B);
  const before = recapCalls.length;
  assert.equal(await h.runtime.recaps.refresh(theirs), null);
  assert.equal(calls.filter((call) => call.prompt === RECAP_SYSTEM_PROMPT).length, before);
});

test('a credential never enters a recap, from the excerpt or from the model', () => {
  const items = [
    { id: 3, model: [{ role: 'assistant', content: [{ type: 'text', text: 'Done.' }] }] },
    { id: 2, model: [{ role: 'user', content: 'my api_key: sk-proj-abcdefghijklmnopqrstuvwx' }] },
    { id: 1, model: [{ role: 'user', content: 'Plan dinner' }] },
  ];
  assert.equal(recapExcerpt(items), 'Person: Plan dinner\nBot: Done.');
  assert.throws(() => cleanRecap('password: hunter22222'), /credential/);
});

test("the excerpt never gives Pi's summary or handoff note to the person", () => {
  const items = [
    {
      id: 6,
      kind: 'pi.reset',
      head: 'self',
      model: [{ role: 'user', content: 'Handoff: the venue is booked; send the invites next.' }],
    },
    {
      id: 5,
      kind: 'pi.assistant',
      model: [{ role: 'assistant', content: [{ type: 'text', text: 'Booked.' }] }],
    },
    {
      id: 4,
      kind: 'pi.compaction',
      head: 2,
      model: [
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: 'The conversation history before this point was compacted into the following summary: they chose the Old Hall.',
            },
          ],
        },
      ],
    },
    { id: 3, kind: 'botroom.input', model: [{ role: 'user', content: 'Book it.' }] },
  ];
  assert.equal(
    recapExcerpt(items),
    [
      'Person: Book it.',
      'Earlier summary: The conversation history before this point was compacted into the following summary: they chose the Old Hall.',
      'Bot: Booked.',
      'Handoff note: Handoff: the venue is booked; send the invites next.',
    ].join('\n'),
  );
});
