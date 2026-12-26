import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createRuntime } from '../../server/runtime/compose.ts';
import {
  household,
  scripted,
  until,
  runs,
  inputs,
  texts,
  settled,
  retry,
  LUNA,
  SOL,
  ASTRA,
  OUT_OF_CREDITS,
} from '../support/message-actions-fixture.ts';
import { SLICE_TOOL_CALLS } from '../../server/store/index.ts';
import { KEY_A } from '../support/openrouter-fixture.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { JsonObject } from '@earendil-works/pi-ai';

import type { PiEntryData } from '../../server/conversation/index.ts';
import type { ModelCall, Script } from '../support/message-actions-fixture.ts';

type Household = Awaited<ReturnType<typeof household>>;
type InputData = PiEntryData & { retryOf?: string; edited?: boolean };
type FailedModel = { errorMessage?: string; failure: { kind: string; text: string } };

const B = 'account:b-account';
const GROK = 'x-ai/grok-4.7',
  HAIKU = 'anthropic/claude-haiku-5.5';

const cleanups: (() => unknown)[] = [];
let shared: Promise<Household> | undefined;
const house = () =>
  (shared ??= household(
    fake<TestContext>({
      after: ((cleanup: () => unknown) => cleanups.push(cleanup)) as TestContext['after'],
    }),
  ));
after(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
});
const failedChat = async (
  h: Household,
  text = 'plan my week',
  {
    account,
    error = OUT_OF_CREDITS,
    script,
  }: { account?: string; error?: string; script?: Script['current'] } = {},
) => {
  const bot = h.runtime.createBot(
    { name: `Bot${randomUUID().slice(0, 4)}`, provider: 'openai', model: 'gpt-6-astra' },
    account,
  );
  const chat = await h.runtime.createChat(bot.id, '', null, account);
  h.script.current = script ?? ((call) => (call.id === 'gpt-6-astra' ? { error } : undefined));
  await h.send(account ?? 'owner', chat.id, text);
  await settled(h, chat.id);
  return { bot, chat };
};

const retryOf = async (h: Household, chatId: string) =>
  (await h.owner.get(`/api/state?chat=${chatId}`)).chats.find(
    (c: { id: string }) => c.id === chatId,
  ).retry;

test('the bot list says a first reply did not finish instead of showing an empty conversation', async () => {
  const h = await house();
  const bot = h.runtime.createBot({
    name: `Bot${randomUUID().slice(0, 4)}`,
    provider: 'openai',
    model: 'gpt-6-astra',
  });
  const opened = await h.owner.post('/api/v1/desks', { botId: bot.id });
  const { chatId } = opened.body.data;
  const preview = async () =>
    (await h.owner.get('/api/state')).chats.find((c: { id: string }) => c.id === chatId).preview;
  assert.equal(await preview(), null);
  h.script.current = () => ({ error: OUT_OF_CREDITS });
  await h.send('owner', chatId, 'plan my week');
  await settled(h, chatId);
  assert.match(await preview(), /^Couldn’t finish/);
});

test('Retry runs the same message again: one new run, no second copy of the message, and the old attempt stays', async () => {
  const h = await house();
  const { chat } = await failedChat(h);
  const view = (await h.owner.get(`/api/state?chat=${chat.id}`)).chats.find(
    (c: { id: string }) => c.id === chat.id,
  );
  assert.deepEqual(
    [view.lastRunStatus, view.retry.canRetry, view.retry.failedModels],
    ['failed', true, [{ provider: 'openai', id: 'gpt-6-astra' }]],
  );
  const state = await h.owner.get(`/api/state?chat=${chat.id}`);
  const failed = state.view.entries
    .flatMap((e: { model: FailedModel[] }) => e.model)
    .find((m: FailedModel) => m.errorMessage);
  assert.deepEqual(
    [failed.failure.kind, failed.failure.text],
    ['credits', 'OpenAI credits ran out'],
  );
  const page = (await h.owner.get(`/api/v1/chats/${chat.id}/transcript`)).data;
  assert.equal(
    page.entries
      .flatMap((e: { model: FailedModel[] }) => e.model)
      .find((m: FailedModel) => m.errorMessage).failure.kind,
    'credits',
  );

  h.script.current = () => undefined;
  const before = (await h.runtime.monitor(chat.id)).entries.length;
  const first = (await runs(h, chat.id))[0];
  const result = await retry(h, chat.id);
  assert.equal(result.status, 202, JSON.stringify(result.body));
  await settled(h, chat.id);
  const log = await inputs(h, chat.id);
  assert.equal(log.length, 2);
  assert.deepEqual(
    [(log[0]!.data as InputData).retryOf, (log[1]!.data as InputData).retryOf],
    [undefined, first!.id],
    'the second copy is marked so the transcript can show the message once',
  );
  assert.equal(
    log[1]!.model![0]!.content,
    'plan my week',
    'the person’s own words, not a made-up message',
  );
  assert.deepEqual(
    (await runs(h, chat.id)).map((r) => r.status),
    ['failed', 'completed'],
  );
  assert.deepEqual(
    (await texts(h, chat.id)).at(-1),
    'gpt-6-astra: Done.',
    'retry uses the same model',
  );
  assert.ok((await h.runtime.monitor(chat.id)).entries.length > before);
  const after = (await h.owner.get(`/api/state?chat=${chat.id}`)).chats.find(
    (c: { id: string }) => c.id === chat.id,
  );
  assert.equal(after.retry, null, 'nothing left to retry once the latest turn answered');
});

for (const status of ['interrupted', 'expired'])
  test(`a reply that ended ${status} can be retried by the person who asked, with the same words`, async () => {
    const h = await house();
    const { chat } = await failedChat(h);
    const [cut] = await runs(h, chat.id);
    h.runtime.store.db.prepare('UPDATE runs SET status=? WHERE id=?').run(status, cut!.id!);
    const view = await retryOf(h, chat.id);
    assert.deepEqual(
      [view.runId, view.canRetry, view.failedModels, view.startedWork],
      [cut!.id, true, [], false],
      'no model is blamed for a reply that was cut off',
    );
    h.script.current = () => undefined;
    assert.equal((await retry(h, chat.id)).status, 202);
    await settled(h, chat.id);
    assert.equal((await inputs(h, chat.id)).at(-1)!.model![0]!.content, 'plan my week');
    assert.equal((await texts(h, chat.id)).at(-1), 'gpt-6-astra: Done.');
    assert.equal(await retryOf(h, chat.id), null);
  });

const remembers = (failAt: number) => (call: ModelCall) =>
  call.step < failAt
    ? {
        tool: ['remember', { note: { title: 'Week plan', body: 'Swimming on Tuesday.' } }] as [
          string,
          JsonObject,
        ],
      }
    : { error: OUT_OF_CREDITS };

test('a retry after half-finished work tells the bot to check first, and only that retry', async () => {
  const h = await house();
  const untouched = await failedChat(h);
  assert.equal((await retryOf(h, untouched.chat.id)).startedWork, false);
  h.script.current = () => undefined;
  await retry(h, untouched.chat.id);
  await settled(h, untouched.chat.id);
  assert.ok(!h.calls.at(-1)!.prompt.includes('<earlier_attempt>'));

  const { chat } = await failedChat(h, 'plan my week', { script: remembers(1) });
  assert.equal((await retryOf(h, chat.id)).startedWork, true);
  h.script.current = () => undefined;
  await retry(h, chat.id);
  await settled(h, chat.id);
  assert.ok(h.calls.at(-1)!.prompt.includes('<earlier_attempt>'));
  await h.send('owner', chat.id, 'and next week?');
  await settled(h, chat.id);
  assert.ok(!h.calls.at(-1)!.prompt.includes('<earlier_attempt>'));
});

test('a second retry still knows about work that the first attempt started', async () => {
  const h = await house();
  const { chat } = await failedChat(h, 'plan my week', { script: remembers(1) });
  h.script.current = () => ({ error: OUT_OF_CREDITS });
  await retry(h, chat.id);
  await settled(h, chat.id);
  assert.equal((await retryOf(h, chat.id)).startedWork, true);
  h.script.current = () => undefined;
  await retry(h, chat.id);
  await settled(h, chat.id);
  assert.ok(h.calls.at(-1)!.prompt.includes('<earlier_attempt>'));
  assert.deepEqual(
    (await runs(h, chat.id)).map((r) => r.status),
    ['failed', 'failed', 'completed'],
  );
});

test('an error inside a request that then finished is not counted as a failure, also after a newer message', async () => {
  const h = await house();
  const { chat } = await failedChat(h);
  const failures = async () =>
    (await h.runtime.attention.snapshot('owner', chat.id)).items.filter(
      (item) => item.chatId === chat.id && item.kind === 'failure',
    ).length;
  assert.equal(await failures(), 1, 'a request that ended in a failure still counts');
  const [run] = await runs(h, chat.id);
  const status = (value: string) =>
    h.runtime.store.db.prepare('UPDATE runs SET status=? WHERE id=?').run(value, run!.id!);
  status('completed');
  assert.equal(await failures(), 0);
  h.script.current = () => undefined;
  await h.send('owner', chat.id, 'and next week?');
  await settled(h, chat.id);
  assert.equal(await failures(), 0);
  status('failed');
  assert.equal(await failures(), 1);
});

test('a long request that fails after its first slice is retried from the person’s own message', async () => {
  const h = await house();
  const { chat } = await failedChat(h, 'plan my whole year', {
    script: (call) => {
      if (!call.input.includes('plan my whole year')) return { error: OUT_OF_CREDITS };
      return call.step <= SLICE_TOOL_CALLS
        ? { tool: ['calculate', { expression: `${call.step}+1` }] }
        : { text: 'Carrying on.' };
    },
  });
  await until(() => h.runtime.store.latestRun(chat.id)?.status === 'failed', 20_000);
  const rows = await runs(h, chat.id);
  assert.ok(rows.length > 1, 'the request reached a second slice');
  const view = await retryOf(h, chat.id);
  assert.deepEqual([view.runId, view.canRetry], [rows.at(-1)!.id, true]);
  h.script.current = () => undefined;
  const result = await fencedRetry(h, chat.id, randomUUID(), view.runId);
  assert.equal(result.status, 202, JSON.stringify(result.body));
  await settled(h, chat.id);
  assert.equal((await inputs(h, chat.id)).at(-1)!.model![0]!.content, 'plan my whole year');
  assert.equal((await texts(h, chat.id)).at(-1), 'gpt-6-astra: Done.');
});

test('a long group request that fails after its first slice is retried by its asker only', async () => {
  const h = await house();
  h.script.current = (call) => {
    if (!call.input.includes('plan our whole year')) return { error: OUT_OF_CREDITS };
    return call.step <= SLICE_TOOL_CALLS
      ? { tool: ['calculate', { expression: `${call.step}+1` }] }
      : { text: 'Carrying on.' };
  };
  const bot = h.runtime.createBot({ name: 'Year Planner', instructions: 'Plan.' });
  const groupId = h.runtime.groupRunner.create({
    account: 'owner',
    name: null,
    people: [B],
    botIds: [bot.id],
    persistent: true,
    actionId: randomUUID(),
  }).id;
  await h.runtime.groupRunner.post({
    groupId,
    account: 'owner',
    content: 'plan our whole year',
    addressed: [bot.id],
    requestId: randomUUID(),
  });
  await until(() => !!h.runtime.groups.backingChat(groupId, bot.id));
  const backing = h.runtime.groups.backingChat(groupId, bot.id)!;
  await until(() => h.runtime.store.latestRun(backing)?.status === 'failed', 20_000);
  const last = h.runtime.store.latestRun(backing)!;
  assert.notEqual(last.id, last.rootRunId, 'the request failed in a later slice');
  const offer = async (account: string) =>
    (
      (await h.runtime.groupRunner.transcript(groupId, account)).retry as {
        runId?: string;
        canRetry?: boolean;
      }[]
    ).map((row) => [row.runId, row.canRetry]);
  assert.deepEqual(await offer('owner'), [[last.id, true]]);
  assert.deepEqual(await offer(B), [[last.id, false]]);
  h.script.current = () => undefined;
  await assert.rejects(
    h.runtime.retryTurn(backing, { account: B, actionId: randomUUID(), expectedRunId: last.id }),
    /Only the person who sent this can retry it/,
  );
  await h.runtime.retryTurn(backing, {
    account: 'owner',
    actionId: randomUUID(),
    expectedRunId: last.id,
  });
  await until(() => h.runtime.store.latestRun(backing)?.status === 'completed', 20_000);
  assert.match(
    String((await inputs(h, backing)).at(-1)!.model![0]!.content),
    /plan our whole year/,
  );
  assert.deepEqual(await offer('owner'), []);
});

test('a model the account cannot run, or a person who cannot see the chat, is refused before anything starts, and the failed turn stays retryable', async () => {
  const h = await house();
  const { chat } = await failedChat(h);
  h.script.current = () => undefined;
  const callsBefore = h.calls.length;
  for (const model of [
    { provider: 'openai', id: 'gpt-nope' },
    { provider: 'openrouter', id: GROK },
    { provider: 'ollama', id: 'llama' },
    { provider: '__proto__', id: 'constructor' },
    { provider: 'openai' },
    'gpt-6-sol',
  ]) {
    const refused = await retry(h, chat.id, { model });
    assert.equal(refused.status, 400, JSON.stringify(model));
  }
  const stranger = await retry(h, chat.id, {}, h.partner);
  assert.deepEqual([stranger.status, stranger.body.error], [404, 'Chat not found.']);
  assert.equal((await runs(h, chat.id)).length, 1, 'no run was begun');
  assert.equal(h.calls.length, callsBefore, 'no model was called');
  assert.equal(
    (await retry(h, chat.id, { scope: 'chat' })).status,
    400,
    'for the rest of the chat needs a model',
  );
  assert.equal(
    (await retry(h, chat.id, { model: { provider: 'openai', id: 'gpt-6-sol' }, scope: 'always' }))
      .status,
    400,
  );
  const usual = h.runtime.store.bot(chat.botId).model;
  const kept = await retry(h, chat.id, {
    model: { provider: 'openai', id: 'gpt-6-sol' },
    scope: 'chat',
  });
  assert.equal(kept.status, 202, 'still retryable after refusals');
  await settled(h, chat.id);
  assert.equal((await texts(h, chat.id)).at(-1), 'gpt-6-sol: Done.');
  assert.deepEqual(
    { ...h.runtime.preferences.chatModel(chat.id).override },
    { provider: 'openai', model: 'gpt-6-sol' },
    'the rest of the chat keeps the chosen model',
  );
  assert.equal(h.runtime.store.bot(chat.botId).model, usual, 'the bot keeps its own');
  const undone = await h.owner.post('/api/v1/preferences/undo', {
    id: kept.body.chatModel.auditId,
    expectedRevision: kept.body.chatModel.auditId,
    botId: chat.botId,
    chatId: chat.id,
  });
  assert.equal(undone.status, 200, JSON.stringify(undone.body));
  assert.equal(h.runtime.preferences.chatModel(chat.id).override, null);
});

test('a pay-per-use model is a person’s own choice: it needs their key and room under their cap', async (t) => {
  const h = await household(t);
  const { chat } = await failedChat(h);
  h.script.current = () => undefined;
  const none = await retry(h, chat.id, { model: { provider: 'openrouter', id: GROK } });
  assert.equal(none.status, 400);
  assert.match(none.body.error, /OpenRouter key/i);
  await h.owner.post('/api/v1/providers/openrouter/key', { key: KEY_A });
  await h.owner.post('/api/v1/budgets', { source: 'openrouter', monthlyUsd: 0.01 });
  h.runtime.costs.record({
    account: 'owner',
    source: 'openrouter',
    kind: 'conversation',
    resource: `openrouter/${HAIKU}`,
    quantity: {},
    amountMicros: 10_000,
    pricing: 'metered',
  });
  const capped = await retry(h, chat.id, { model: { provider: 'openrouter', id: GROK } });
  assert.equal(capped.status, 400);
  assert.match(capped.body.error, /limit/i);
  assert.equal(
    h.calls.filter((c) => c.provider === 'openrouter').length,
    0,
    'nothing was sent to the paid provider',
  );
  await h.owner.post('/api/v1/budgets', { source: 'openrouter', monthlyUsd: 5 });
  const ok = await retry(h, chat.id, { model: { provider: 'openrouter', id: GROK } });
  assert.equal(ok.status, 202, JSON.stringify(ok.body));
  await settled(h, chat.id);
  assert.equal(h.calls.filter((c) => c.provider === 'openrouter').length, 1);
});

test('one click is one run: a double click, a replay and two different clicks never start two', async () => {
  const h = await house();
  const { chat } = await failedChat(h);
  h.script.current = () => ({ hang: true });
  const actionId = randomUUID();
  const [a, b] = await Promise.all([
    retry(h, chat.id, { actionId }),
    retry(h, chat.id, { actionId }),
  ]);
  assert.ok(
    [a.status, b.status].every((s) => s === 202 || s === 200),
    JSON.stringify([a.body, b.body]),
  );
  assert.equal(a.body.id, b.body.id, 'the same submission');
  assert.equal((await runs(h, chat.id)).length, 2);
  const other = await retry(h, chat.id);
  assert.equal(other.status, 400);
  assert.equal((await runs(h, chat.id)).length, 2);
  await h.runtime.stop(chat.id);
  await settled(h, chat.id);
  const view = (await h.owner.get(`/api/state?chat=${chat.id}`)).chats.find(
    (c: { id: string }) => c.id === chat.id,
  );
  assert.equal(view.retry, null);
  const replay = await retry(h, chat.id, { actionId });
  assert.deepEqual([replay.status, replay.body.id, replay.body.replayed], [202, a.body.id, true]);
  assert.equal((await runs(h, chat.id)).length, 2);
});

test('a group bot’s failure is retried as the same asker, by that asker only', async () => {
  const h = await house();
  const bot = h.runtime.createBot({ name: 'Chef', provider: 'openai', model: 'gpt-6-astra' }, 'bk');
  const group = h.runtime.groupRunner.create({
    account: 'owner',
    name: 'Home',
    people: [B],
    botIds: [bot.id],
    persistent: true,
    actionId: randomUUID(),
  });
  h.script.current = () => ({ error: OUT_OF_CREDITS });
  await h.runtime.groupRunner.post({
    groupId: group.id,
    account: B,
    content: 'dinner?',
    addressed: [bot.id],
    requestId: randomUUID(),
  });
  const chatId = await (async () => {
    await until(() => h.runtime.groups.backingChat(group.id, bot.id));
    return h.runtime.groups.backingChat(group.id, bot.id)!;
  })();
  await until(() => h.runtime.store.latestRun(chatId)?.status === 'failed');
  h.script.current = () => undefined;
  const transcript = await h.owner.get(`/api/groups/transcript?group=${group.id}`);
  assert.equal(
    transcript.items.find((item: { failed?: boolean; failure: { kind: string } }) => item.failed)
      .failure.kind,
    'credits',
  );
  assert.deepEqual(
    transcript.retry.map((r: { botId: string; canRetry: boolean }) => [r.botId, r.canRetry]),
    [[bot.id, false]],
    'the owner did not ask',
  );
  const direct = await retry(h, chatId, {}, h.partner);
  assert.equal(direct.status, 400, 'a group’s bot chat is written to through the group');
  const wrong = await h.owner.post('/api/groups/retry', {
    groupId: group.id,
    bot: bot.id,
    actionId: randomUUID(),
  });
  assert.equal(wrong.status, 400);
  assert.match(wrong.body.error, /Only the person who sent this/);
  const asker = await h.partner.get(`/api/groups/transcript?group=${group.id}`);
  assert.equal(asker.retry[0].canRetry, true);
  const ok = await h.partner.post('/api/groups/retry', {
    groupId: group.id,
    bot: bot.id,
    actionId: randomUUID(),
    model: { provider: 'openai', id: 'gpt-6-sol' },
  });
  assert.equal(ok.status, 202, JSON.stringify(ok.body));
  await settled(h, chatId);
  assert.equal(
    h.runtime.requesters.root(h.runtime.store.latestRun(chatId)!.rootRunId),
    B,
    'it runs as the asker',
  );
  assert.equal((await texts(h, chatId)).at(-1), 'gpt-6-sol: Done.');
  assert.equal(
    (
      await h.partner.post('/api/groups/retry', {
        groupId: group.id,
        bot: 'nobody',
        actionId: randomUUID(),
      })
    ).status,
    400,
  );
});

test('Regenerate and Edit and resend share the route: an answered latest turn, an optional model, optional new text, one run per click', async () => {
  const h = await house();
  const bot = h.runtime.createBot({ name: 'Regen', provider: 'openai', model: 'gpt-6-astra' });
  const chat = await h.runtime.createChat(bot.id, '', null, 'owner');
  h.script.current = () => undefined;
  await h.send('owner', chat.id, 'first question');
  await settled(h, chat.id);
  assert.equal((await retry(h, chat.id)).status, 400);
  assert.equal((await retry(h, chat.id, { regenerate: 'yes' })).status, 400);
  const first = (await runs(h, chat.id))[0];
  const again = await retry(h, chat.id, {
    regenerate: true,
    model: { provider: 'openai', id: 'gpt-6-sol' },
  });
  assert.equal(again.status, 202, JSON.stringify(again.body));
  await settled(h, chat.id);
  let log = await inputs(h, chat.id);
  assert.deepEqual(
    [
      (log.at(-1)!.data as InputData).retryOf,
      (log.at(-1)!.data as InputData).edited,
      log.at(-1)!.model![0]!.content,
    ],
    [first!.id, undefined, 'first question'],
  );
  assert.equal((await texts(h, chat.id)).at(-1), 'gpt-6-sol: Done.');
  assert.equal(h.runtime.preferences.chatModel(chat.id).override, null);
  const edited = await retry(h, chat.id, { content: 'second question, reworded' });
  assert.equal(edited.status, 202, JSON.stringify(edited.body));
  await settled(h, chat.id);
  log = await inputs(h, chat.id);
  assert.deepEqual(
    [(log.at(-1)!.data as InputData).edited, log.at(-1)!.model![0]!.content],
    [true, 'second question, reworded'],
  );
  for (const content of ['', '   ', 5, null])
    if (content !== null)
      assert.equal((await retry(h, chat.id, { content })).status, 400, String(content));
  h.script.current = () => ({ hang: true });
  assert.equal((await retry(h, chat.id, { regenerate: true })).status, 202);
  const count = (await runs(h, chat.id)).length;
  assert.equal((await retry(h, chat.id, { regenerate: true })).status, 400, 'busy');
  await h.runtime.stop(chat.id);
  await settled(h, chat.id);
  assert.equal(
    (await retry(h, chat.id, { regenerate: true })).status,
    400,
    'a Stop is neither failed nor answered',
  );
  assert.equal((await runs(h, chat.id)).length, count);
});

test('an admission crash after the retry run row committed keeps the failed turn retryable until a newer turn reaches Pi (R4N-1)', async (t) => {
  const calls: ModelCall[] = [],
    script: Script = { current: () => undefined };
  const dir = await mkdtemp(join(tmpdir(), 'botroom-retrycrash-'));
  const original = { log: console.log, error: console.error, warn: console.warn };
  for (const name of ['log', 'error', 'warn'] as const) console[name] = () => {};
  const open = () =>
    createRuntime(dir, {
      models: scripted(calls, script),
      modelChoices: [LUNA, SOL, ASTRA],
      keySecret: 'test-secret-that-is-long-enough-1234',
    });
  let runtime = await open();
  t.after(async () => {
    Object.assign(console, original);
    await runtime.close().catch(() => {});
    await rm(dir, { recursive: true, force: true });
  });
  const bot = runtime.createBot({ name: 'Crashy', provider: 'openai', model: 'gpt-6-astra' });
  const chat = await runtime.createChat(bot.id, '');
  script.current = (call) => (call.id === 'gpt-6-astra' ? { error: OUT_OF_CREDITS } : undefined);
  await (
    await runtime.submit(chat.id, 'plan my week', randomUUID(), null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    })
  ).wait(ctx);
  await until(() => !runtime.store.run(chat.id));
  const failed = runtime.store.latestRun(chat.id)!;
  assert.equal(failed.status, 'failed');
  runtime.store.beginRun(chat.id, 'retry-click-D', null);
  await runtime.close();
  runtime = await open();
  const state = await (async () => {
    const s = runtime.store.latestRun(chat.id);
    return s;
  })();
  assert.equal(state!.id, failed.id, 'a run that never reached Pi is not the chat’s latest turn');
  script.current = () => undefined;
  await assert.rejects(
    runtime.retryTurn(chat.id, { account: 'owner', actionId: 'click-D' }),
    /never started/,
  );
  const fresh = await runtime.retryTurn(chat.id, { account: 'owner', actionId: 'click-E' });
  await (async () => {
    for (let i = 0; i < 800 && runtime.store.run(chat.id); i++)
      await new Promise((r) => setTimeout(r, 5));
  })();
  assert.ok(fresh.id);
  const rows = runtime.store.db
    .prepare('SELECT requestId, status FROM runs WHERE chatId=? ORDER BY created, rowid')
    .all(chat.id);
  assert.deepEqual(
    rows.map((r) => r.status),
    ['failed', 'unsent', 'completed'],
    JSON.stringify(rows),
  );
});

test('an admission crash on a first-time message still reads as interrupted, with a failure item in attention (R4N-1 scope)', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-firstcrash-'));
  const original = { log: console.log, error: console.error, warn: console.warn };
  for (const name of ['log', 'error', 'warn'] as const) console[name] = () => {};
  const open = () =>
    createRuntime(dir, {
      models: scripted([], { current: () => undefined }),
      modelChoices: [LUNA, SOL, ASTRA],
      keySecret: 'test-secret-that-is-long-enough-1234',
    });
  let runtime = await open();
  t.after(async () => {
    Object.assign(console, original);
    await runtime.close().catch(() => {});
    await rm(dir, { recursive: true, force: true });
  });
  const bot = runtime.createBot({ name: 'First', provider: 'openai', model: 'gpt-6-astra' });
  const chat = await runtime.createChat(bot.id, '');
  runtime.store.beginRun(chat.id, randomUUID(), null);
  await runtime.close();
  runtime = await open();
  assert.equal(runtime.store.latestRun(chat.id)!.status, 'interrupted');
  const snapshot = await runtime.attention.snapshot('owner', chat.id);
  assert.ok(JSON.stringify(snapshot).includes('"failure"'), JSON.stringify(snapshot).slice(0, 400));
});

const fencedRetry = async (
  h: Household,
  chatId: string,
  operationId: string,
  expectedRunId: unknown,
) => {
  const { status, body } = await h.owner.post(`/api/v1/chats/${chatId}/retry`, {
    operationId,
    expectedRunId,
  });
  return { status, body: body.data ?? body };
};

test('a lost response replays the one attempt, even after the chat has moved on', async () => {
  const h = await house();
  const { chat } = await failedChat(h);
  const [failed] = await runs(h, chat.id);
  h.script.current = () => undefined;
  const operationId = randomUUID(),
    callsBefore = h.calls.length;
  const first = await fencedRetry(h, chat.id, operationId, failed!.id);
  assert.equal(first.status, 202, JSON.stringify(first.body));
  await settled(h, chat.id);
  const replay = await fencedRetry(h, chat.id, operationId, failed!.id);
  assert.deepEqual(
    [replay.status, replay.body.id, replay.body.replayed],
    [202, first.body.id, true],
  );
  await h.send('owner', chat.id, 'a newer message');
  await settled(h, chat.id);
  const callsAfterNewer = h.calls.length;
  const late = await fencedRetry(h, chat.id, operationId, failed!.id);
  assert.deepEqual(
    [late.status, late.body.id, late.body.replayed],
    [202, first.body.id, true],
    'the first outcome wins over the fence',
  );
  assert.equal(
    (await runs(h, chat.id)).length,
    3,
    'the failed turn, its one retry and the newer message',
  );
  assert.equal(h.calls.length, callsAfterNewer, 'the replay called no model');
  assert.equal(
    callsAfterNewer - callsBefore,
    2,
    'one model call for the retry and one for the newer message',
  );
});

test('a competing retry is refused without a second model run', async () => {
  const h = await house();
  const { chat } = await failedChat(h);
  const [failed] = await runs(h, chat.id);
  assert.equal((await retry(h, chat.id)).status, 202);
  await settled(h, chat.id);
  assert.deepEqual(
    (await runs(h, chat.id)).map((r) => r.status),
    ['failed', 'failed'],
  );
  h.script.current = () => undefined;
  const callsBefore = h.calls.length;
  const refused = await fencedRetry(h, chat.id, randomUUID(), failed!.id);
  assert.equal(refused.status, 400, JSON.stringify(refused.body));
  assert.match(refused.body.error.message, /Only the latest reply can be retried/);
  assert.equal((await runs(h, chat.id)).length, 2, 'no run was begun');
  assert.equal(h.calls.length, callsBefore, 'no model was called');
});
