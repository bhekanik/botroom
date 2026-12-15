import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Type } from '@earendil-works/pi-ai';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { modelTools } from '../../server/models/index.ts';
import { OPENAI } from '../support/model-ids.fixture.ts';
import { fake as standIn } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { Access } from '../../server/access/index.ts';
import type { RuntimeOptions } from '../../server/runtime/compose.ts';

type Choice = NonNullable<RuntimeOptions['modelChoices']>[number];
type Reply = { status: number; data?: Record<string, unknown>; error?: { message: string } };

const SOL = { provider: 'openai', model: 'gpt-6.1-sol' };
const OWNER = 'owner';

async function harness(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-bots-model-'));
  const models = createModels();
  models.setProvider(openaiProvider());
  const runtime = await createRuntime(dir, {
    models,
    modelChoices: OPENAI.map((id) =>
      standIn<Choice>({ provider: 'openai', id, name: id, input: ['text', 'image'] }),
    ),
  });
  const access = standIn<Access>({
    identity: async (headers) => {
      const h = headers as Record<string, string>;
      return {
        accountId: h['x-test-account']!,
        context: 'ctx',
        owner: h['x-test-account'] === 'bk',
        ...(h['x-test-token']
          ? { token: { id: 'token', name: 'Automation', scopes: ['read', 'chat'], bots: null } }
          : {}),
      };
    },
  });
  const server = createHttpServer(runtime, { access, publicOrigin: 'http://127.0.0.1' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = async (
    path: string,
    body: unknown,
    headers: Record<string, string> = {},
  ): Promise<Reply> => {
    const response = await fetch(url + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-account': 'bk', ...headers },
      body: JSON.stringify(body),
    });
    return { status: response.status, ...((await response.json()) as object) };
  };
  const ada = runtime.createBot({ name: 'Ada', provider: 'openai', model: 'gpt-6-luna' });
  const bea = runtime.createBot({ name: 'Bea', provider: 'openai', model: 'gpt-5.5' });
  const cy = runtime.createBot({ name: 'Cy', ...SOL });
  const theirs = runtime.createBot(
    { name: 'Theirs', provider: 'openai', model: 'gpt-6-luna' },
    'account:other',
  );
  const model = (id: string) => {
    const bot = runtime.store.bot(id);
    return `${bot.provider}/${bot.model}`;
  };
  const auditCount = () =>
    (
      runtime.store.db.prepare('SELECT COUNT(*) AS count FROM preference_audit').get() as {
        count: number;
      }
    ).count;
  return { runtime, post, ada, bea, cy, theirs, model, auditCount };
}

test('a person puts every bot they own and new bots on one model, and one Undo puts each back', async (t) => {
  const h = await harness(t);
  const chat = await h.runtime.createChat(h.ada.id);
  h.runtime.preferences.change(
    {
      botId: h.ada.id,
      chatId: chat.id,
      setting: 'chat_model',
      value: { provider: 'openai', model: 'gpt-5.5' },
      expectedRevision: 0,
    },
    'human',
    { account: OWNER },
  );

  const applied = await h.post('/api/v1/preferences/bots-model', SOL);
  assert.equal(applied.status, 200, applied.error?.message ?? '');
  assert.equal(applied.data!.changedBots, 2);
  assert.equal(applied.data!.newBots, true);
  assert.equal(applied.data!.chatsKeepingModel, 1);
  assert.equal(h.model(h.ada.id), 'openai/gpt-6.1-sol');
  assert.equal(h.model(h.bea.id), 'openai/gpt-6.1-sol');
  assert.equal(h.model(h.theirs.id), 'openai/gpt-6-luna');
  assert.deepEqual(h.runtime.modelSettings.job('new_bot'), SOL);
  assert.deepEqual(
    { ...h.runtime.preferences.chatModel(chat.id).override },
    { provider: 'openai', model: 'gpt-5.5' },
  );

  const id = applied.data!.auditId as number;
  const members = h.runtime.store.db
    .prepare('SELECT setting, actor FROM preference_audit WHERE batch=? ORDER BY setting')
    .all(id) as { setting: string; actor: string }[];
  assert.deepEqual(
    members.map((row) => row.setting),
    [`model:${h.ada.id}`, `model:${h.bea.id}`, 'models:new_bot'].sort(),
  );
  assert.ok(members.every((row) => row.actor === 'human'));
  assert.ok(
    h.runtime.preferences
      .inspect(h.ada.id, chat.id)
      .audit.some((row) => row.id === id && row.setting === `bots_model:${OWNER}`),
  );

  const undone = await h.post('/api/v1/preferences/bots-model/undo', {
    id,
    expectedRevision: id,
  });
  assert.equal(undone.status, 200, undone.error?.message ?? '');
  assert.equal(h.model(h.ada.id), 'openai/gpt-6-luna');
  assert.equal(h.model(h.bea.id), 'openai/gpt-5.5');
  assert.equal(h.model(h.cy.id), 'openai/gpt-6.1-sol');
  assert.equal(h.runtime.modelSettings.job('new_bot'), null);
  assert.deepEqual(
    { ...h.runtime.preferences.chatModel(chat.id).override },
    { provider: 'openai', model: 'gpt-5.5' },
  );
});

test('the chat Undo of the change runs the same one-step undo', async (t) => {
  const h = await harness(t);
  const chat = await h.runtime.createChat(h.ada.id);
  const applied = h.runtime.preferences.applyBots({ model: SOL }, 'human', {
    account: OWNER,
    newBots: true,
  });
  const undone = await h.post('/api/v1/preferences/undo', {
    botId: h.ada.id,
    chatId: chat.id,
    id: applied.auditId,
    expectedRevision: applied.auditId,
  });
  assert.equal(undone.status, 200, undone.error?.message ?? '');
  assert.equal(h.model(h.ada.id), 'openai/gpt-6-luna');
  assert.equal(h.model(h.bea.id), 'openai/gpt-5.5');
  assert.equal(h.runtime.modelSettings.job('new_bot'), null);
});

test('a token, a bot actor without a person and another account cannot change every bot', async (t) => {
  const h = await harness(t);
  const before = h.auditCount();
  const token = await h.post('/api/v1/preferences/bots-model', SOL, { 'x-test-token': 'yes' });
  assert.equal(token.status, 403);
  for (const actor of ['undo', 'token', 'human_exact_review'])
    assert.throws(
      () =>
        h.runtime.preferences.applyBots({ model: SOL }, actor, { account: OWNER, newBots: true }),
      /Only a person, or a bot the person asked/,
    );
  const applied = h.runtime.preferences.applyBots({ model: SOL }, 'human', {
    account: OWNER,
    newBots: true,
  });
  const other = await h.post(
    '/api/v1/preferences/bots-model/undo',
    { id: applied.auditId, expectedRevision: applied.auditId },
    { 'x-test-account': 'other' },
  );
  assert.equal(other.status, 400);
  assert.equal(h.model(h.ada.id), 'openai/gpt-6.1-sol');
  assert.equal(h.auditCount(), before + 4);
});

test('a person who is not the workspace owner changes only their own bots', async (t) => {
  const h = await harness(t);
  const applied = await h.post('/api/v1/preferences/bots-model', SOL, {
    'x-test-account': 'other',
  });
  assert.equal(applied.status, 200, applied.error?.message ?? '');
  assert.equal(applied.data!.changedBots, 1);
  assert.equal(applied.data!.newBots, false);
  assert.equal(h.model(h.theirs.id), 'openai/gpt-6.1-sol');
  assert.equal(h.model(h.ada.id), 'openai/gpt-6-luna');
  assert.equal(h.runtime.modelSettings.job('new_bot'), null);
});

test('pay-per-use models follow the single-change rule', async (t) => {
  const h = await harness(t);
  const paid = { provider: 'openrouter', model: 'anthropic/claude-opus-5' };
  assert.throws(
    () =>
      h.runtime.preferences.applyBots({ model: paid }, 'bot', {
        account: OWNER,
        paidByPerson: false,
        newBots: false,
      }),
    /Only a person can choose a pay-per-use OpenRouter model/,
  );
  assert.throws(
    () =>
      h.runtime.preferences.applyBots({ model: paid }, 'human', {
        account: OWNER,
        newBots: false,
      }),
    /Choose an OpenRouter model from your own list/,
  );
  assert.throws(
    () =>
      h.runtime.preferences.applyBots(
        { model: { provider: 'openai', model: 'not-offered' } },
        'human',
        { account: OWNER, newBots: true },
      ),
    /Choose a currently entitled subscription model/,
  );
  assert.equal(h.model(h.ada.id), 'openai/gpt-6-luna');
});

test('a failure part way leaves every bot and the new-bot model as they were', async (t) => {
  const h = await harness(t);
  const before = h.auditCount();
  const real = h.runtime.preferences.newBots!;
  h.runtime.preferences.newBots = {
    ...real,
    set: () => {
      throw new Error('The disk is full.');
    },
  };
  assert.throws(
    () =>
      h.runtime.preferences.applyBots({ model: SOL }, 'human', { account: OWNER, newBots: true }),
    /The disk is full/,
  );
  h.runtime.preferences.newBots = real;
  assert.equal(h.model(h.ada.id), 'openai/gpt-6-luna');
  assert.equal(h.model(h.bea.id), 'openai/gpt-5.5');
  assert.equal(h.runtime.modelSettings.job('new_bot'), null);
  assert.equal(h.auditCount(), before);
});

test('undo refuses, and changes nothing, when one bot changed again since', async (t) => {
  const h = await harness(t);
  const applied = h.runtime.preferences.applyBots({ model: SOL }, 'human', {
    account: OWNER,
    newBots: true,
  });
  h.runtime.preferences.change(
    { botId: h.bea.id, setting: 'model', value: { provider: 'openai', model: 'gpt-5.4' } },
    'human',
    { account: OWNER },
  );
  assert.throws(
    () =>
      h.runtime.preferences.undoBots(
        { id: applied.auditId, expectedRevision: applied.auditId },
        OWNER,
      ),
    /Bea’s model changed again since/,
  );
  assert.equal(h.model(h.ada.id), 'openai/gpt-6.1-sol');
  assert.deepEqual(h.runtime.modelSettings.job('new_bot'), SOL);
});

test('set_bots_model runs only when the person asked in this conversation', async (t) => {
  const h = await harness(t);
  const chat = await h.runtime.createChat(h.ada.id);
  type Run = (...args: unknown[]) => Promise<Record<string, unknown>>;
  const tools = modelTools<{ name: string; run: Run }>({
    tool: (name, _description, _parameters, run) => ({ name, run: run as Run }),
    Type,
    store: { log: () => {}, db: h.runtime.store.db },
    privacy: { ownsBot: (account, botId) => account === OWNER && botId === h.ada.id },
    preferences: h.runtime.preferences,
    accountOf: () => OWNER,
    usableModelsNow: async () => [],
    modelFallback: { sameModel: () => true, chain: () => [] },
    currentModel: () => ({ name: 'GPT-6 Luna' }),
    modelName: (_account, ref) => ref.model,
    SAME_MODEL_SETTING: 'Settings',
    requestableModel: async (_chat, model) => ({
      provider: model.provider,
      id: model.id,
      name: 'GPT-6.1 Sol',
      payPerUse: false,
    }),
    humanTurn: () => true,
  });
  const set = tools.find((tool) => tool.name === 'set_bots_model')!;
  const origin = (runId: string, source: string, words = 'person') =>
    h.runtime.store.db
      .prepare('INSERT INTO run_origins(runId,source,inputHash,words) VALUES (?,?,?,?)')
      .run(runId, source, 'hash', words);
  origin('scheduled', 'reminder');
  origin('token', 'owner', 'token');
  origin('asked', 'owner');
  const call = (chatRow: { id: string; parentId: string | null }, runId: string | null) =>
    set.run(
      { provider: 'openai', id: 'gpt-6.1-sol' },
      {},
      {},
      chatRow,
      { id: h.ada.id, name: 'Ada' },
      { run: runId ? { id: runId } : null },
    );
  const here = { id: chat.id, parentId: null };
  for (const [chatRow, runId] of [
    [here, null],
    [here, 'scheduled'],
    [here, 'token'],
    [{ id: chat.id, parentId: 'parent' }, 'asked'],
  ] as const)
    await assert.rejects(call(chatRow, runId), /Only the person can ask you.*Nothing changed/);
  assert.equal(h.model(h.ada.id), 'openai/gpt-6-luna');

  const result = await call(here, 'asked');
  assert.equal(result.changedBots, 2);
  assert.equal(result.newBots, true);
  assert.equal(h.model(h.bea.id), 'openai/gpt-6.1-sol');
  const members = h.runtime.store.db
    .prepare('SELECT actor FROM preference_audit WHERE batch=?')
    .all(result.auditId as number) as { actor: string }[];
  assert.ok(members.length === 3 && members.every((row) => row.actor === 'bot'));

  const newOnly = await call(here, 'asked').catch((error: Error) => error);
  assert.match((newOnly as Error).message, /Your bots already use that model/);
});

test('a bot’s model options list strong models first and a new bot starts on a strong model', async (t) => {
  const h = await harness(t);
  const options = h.runtime.preferences.inspect(h.ada.id).options.models;
  assert.deepEqual(
    options.slice(0, 3).map((m) => m.id),
    ['gpt-5.6-sol', 'gpt-6-sol', 'gpt-6.1-sol'],
  );
  assert.equal(
    h.runtime.modelSettings.curated().find((m) => m.id === 'gpt-6.1-sol')?.tier,
    'strongest',
  );
  assert.equal(h.model(h.runtime.createBot({ name: 'Newcomer' }).id), 'openai/gpt-6.1-sol');
});
