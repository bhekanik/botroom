import test from 'node:test';
import assert from 'node:assert/strict';
import { household, until } from '../support/delegation-fixture.ts';
import type { ModelCall } from '../support/delegation-fixture.ts';
import type { PiEntryData } from '../../server/conversation/index.ts';

type Household = Awaited<ReturnType<typeof household>>;

const STALLED =
  'I stopped here: three rounds in a row made no progress, so another one would only repeat itself. Tell me what to change, or say continue to try again.';
const isSlice = (call: ModelCall) => /Botroom slice \d+ of the person's request/.test(call.input);
const notices = (h: Household, chatId: string) =>
  (
    h.runtime.store.db
      .prepare("SELECT payloadJson FROM journal_entries WHERE chatId=? AND kind='outcome'")
      .all(chatId) as { payloadJson: string }[]
  ).map((row) => JSON.parse(row.payloadJson).text);
const lead = (h: Household) =>
  h.runtime.createBot({ name: 'Lead', provider: 'openai', model: 'gpt-6-sol' });
const mate = (h: Household, name: string) =>
  h.runtime.createBot({ name, provider: 'openai', model: 'gpt-6-astra' }).name;

test('a request goes on when the last three teammates of its full slice answered without a tool call, and its next slice names the slice that ended here', async (t) => {
  const h = await household(t);
  const { store } = h.runtime;
  const names = ['Ann', 'Ben', 'Cas'].map((name) => mate(h, name));
  const chat = await h.runtime.desks.ensure(lead(h).id, 'owner');
  let resumed = false,
    refused = false;
  h.script.current = (call) => {
    if (call.id !== 'gpt-6-sol') return { text: 'Answered.' };
    if (isSlice(call)) {
      resumed = true;
      return { text: 'All done.' };
    }
    const used = store.sliceToolCalls(store.latestRun(chat.id)!.id);
    if (used < 47) return { tool: ['calculate', { expression: '1+1' }] };
    if (used < 50)
      return { tool: ['message_bot', { bot: names[used - 47]!, message: 'A quick question' }] };
    if (refused) return { text: 'Going on.' };
    refused = true;
    return { tool: ['calculate', { expression: '1+1' }] };
  };
  await h.send('owner', chat.id, 'work through all of it');
  await until(() => (resumed && !store.run(chat.id)) || notices(h, chat.id).length > 0, 15_000);

  const runs = store.slicesOf(store.latestRun(chat.id)!.rootRunId);
  const root = runs[0]!.rootRunId;
  assert.deepEqual(notices(h, chat.id), [], 'the request was not stopped');
  assert.equal(resumed, true, 'the next slice started');
  assert.deepEqual(
    runs.slice(1, 4).map((run) => store.sliceToolCalls(run.id)),
    [0, 0, 0],
    'the three teammates made no tool call',
  );
  assert.ok(
    runs.slice(1, 4).every((run) => run.chatId !== chat.id),
    'and they ran in chats of their own',
  );
  assert.equal(store.sliceToolCalls(runs[0]!.id), 50, 'the first slice used its 50 calls');
  assert.equal(runs.at(-1)!.chatId, chat.id);
  assert.equal(
    runs.at(-1)!.requestId,
    `slice-${root}-after-${runs[0]!.id}`,
    'the durable continuation binds its id to the original caller slice, not teammate count',
  );
  const mark = (await h.runtime.monitor(chat.id)).entries.find(
    (entry) => entry.kind === 'botroom.input' && entry.data?.continues,
  );
  assert.equal(
    (mark!.data as PiEntryData & { after?: string }).after,
    runs[0]!.id,
    'the next slice names the slice that ended in this conversation, not the teammate',
  );
  const callsBefore = h.calls.length;
  store.db
    .prepare("UPDATE run_follow_through SET status='pending' WHERE sourceRunId=?")
    .run(runs[0]!.id);
  await until(
    () =>
      store.db.prepare('SELECT status FROM run_follow_through WHERE sourceRunId=?').get(runs[0]!.id)
        ?.status === 'started',
  );
  assert.equal(
    store.db.prepare('SELECT status FROM run_follow_through WHERE sourceRunId=?').get(runs[0]!.id)
      ?.status,
    'started',
    'replaying the original obligation recognizes the admitted continuation',
  );
  assert.equal(store.slicesOf(root).length, runs.length, 'replay starts no duplicate slice');
  assert.equal(h.calls.length, callsBefore, 'replay repeats no model or teammate work');
});

test('three slices of the conversation with no tool call stop the request, whatever its teammates did', async (t) => {
  const h = await household(t);
  const { store } = h.runtime;
  const name = mate(h, 'Ann');
  const chat = await h.runtime.desks.ensure(lead(h).id, 'owner');
  const begin = store.beginRun.bind(store),
    shortened = new Set();
  store.beginRun = (chatId, ...rest) => {
    const run = begin(chatId, ...rest);
    if (chatId !== chat.id || shortened.has(run.id)) return run;
    shortened.add(run.id);
    store.db
      .prepare('UPDATE runs SET deadline=? WHERE id=?')
      .run(Date.now() + (shortened.size === 1 ? 1500 : 300), run.id);
    if (shortened.size === 4) {
      late = true;
      const teammate = store.chats().find((c) => c.parentId === chat.id)!;
      const lateRun = begin(teammate.id, 'delegate-late', store.run(chat.id))!;
      store.chargeTool(teammate.id, 'late-tool');
      store.finishRun(lateRun.id, 'completed');
    }
    return store.run(chatId)!;
  };
  const own = () =>
    store.slicesOf(store.latestRun(chat.id)!.rootRunId).filter((run) => run.chatId === chat.id);
  let asked = false,
    late = false;
  h.script.current = (call) => {
    if (call.id !== 'gpt-6-sol') return { text: 'Answered.' };
    if (!asked) {
      asked = true;
      return { tool: ['message_bot', { bot: name, message: 'A quick question' }] };
    }
    return { hang: true };
  };
  await h.send('owner', chat.id, 'work through all of it');
  await until(() => notices(h, chat.id).length > 0, 20_000);
  await until(() => !store.run(chat.id), 2000);

  assert.deepEqual(notices(h, chat.id), [STALLED]);
  assert.equal(late, true, 'a teammate worked during the last slice');
  assert.deepEqual(
    own().map((run) => store.sliceToolCalls(run.id)),
    [1, 0, 0, 0],
    'it stopped after three slices with no tool call, and no fifth began',
  );
});
