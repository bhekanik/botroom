import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { fake } from '../support/fake.ts';
import type { AssistantMessage } from '@earendil-works/pi-ai';

import type { Person } from '../../server/access/index.ts';
import type { Runtime } from '../../server/runtime/compose.ts';

type State = {
  dreams: unknown[];
  failDream: boolean;
  onDream?: (() => void) | null;
  gate?: Promise<unknown>;
  release?: (value?: unknown) => void;
};

const B = 'account:b-account';

function models(state: State) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context, options) => {
    const user = context.messages.findLast((x) => x.role === 'user');
    const input =
      typeof user?.content === 'string'
        ? user.content
        : (user?.content ?? []).map((c: { type: string; text?: string }) => c.text ?? '').join('');
    const message: AssistantMessage = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: [{ type: 'text', text: 'Noted: Mum is allergic to shellfish.' }],
      stopReason: 'stop',
      timestamp: Date.now(),
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    };
    const stream = createAssistantMessageEventStream();
    const finish = () => {
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: 'stop', message });
      stream.end(message);
    };
    if (/slow/.test(input)) {
      options?.signal?.addEventListener(
        'abort',
        () => {
          const aborted: AssistantMessage = { ...message, stopReason: 'aborted', content: [] };
          stream.push({ type: 'error', reason: 'aborted', error: aborted });
          stream.end(aborted);
        },
        { once: true },
      );
      state.gate!.then(finish, () => {});
    } else queueMicrotask(finish);
    return stream;
  };
  return m;
}

let shared: ReturnType<typeof build> | null = null,
  botCount = 0;
async function build() {
  const state: State = { dreams: [], failDream: false };
  state.gate = new Promise((resolve) => {
    state.release = resolve;
  });
  const dir = await mkdtemp(join(tmpdir(), 'botroom-closing-'));
  const runtime = await createRuntime(dir, {
    models: models(state),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    dreamGenerate: async ({ input }) => {
      state.dreams.push(input);
      state.onDream?.();
      if (state.failDream) throw new Error('provider down');
      return (input as { sources: unknown[] }).sources.length
        ? JSON.stringify({
            notes: [
              { title: 'Mum’s allergy', body: 'Mum is allergic to shellfish.', sources: [0] },
            ],
            reason: 'kept the allergy',
          })
        : '{"notes":[],"reason":"nothing new"}';
    },
  });
  runtime.setPeople(() => [
    fake<Person>({ key: 'owner', name: 'Alex' }),
    fake<Person>({ key: B, name: 'Naledi' }),
  ]);
  const close = async () => {
    state.release!();
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  };
  const bot: { current?: { id: string } } = {};
  const group = (persistent = false) =>
    runtime.groupRunner.create(
      fake<Parameters<Runtime['groupRunner']['create']>[0]>({
        account: 'owner',
        people: [B],
        botIds: [bot.current!.id],
        persistent,
        actionId: randomUUID(),
      }),
    ).id;
  const age = (groupId: string, ms: number) =>
    runtime.store.db
      .prepare('UPDATE groups SET lastActivity=? WHERE id=?')
      .run(Date.now() - ms, groupId);
  const get = (groupId: string) => runtime.groups.get(groupId)!;
  const settle = async (predicate: () => unknown, timeout = 8000) => {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      if (await predicate()) return;
      await new Promise((r) => setTimeout(r, 30));
    }
    throw new Error('never settled');
  };
  return { runtime, state, bot, group, age, get, settle, close };
}
after(async () => {
  if (shared) await (await shared).close();
});
async function household() {
  shared ??= build();
  const h = await shared,
    name = botCount++ ? `Chef${botCount}` : 'Chef';
  h.state.failDream = false;
  h.state.dreams.length = 0;
  h.state.onDream = null;
  const chef = h.runtime.createBot({ name, instructions: 'Meal plans.' }, 'owner');
  h.runtime.store.db
    .prepare("INSERT INTO bot_shares VALUES (?,?,'owner',?)")
    .run(chef.id, B, Date.now());
  h.bot.current = chef;
  return { ...h, chef, name };
}

const DAY = 86_400_000;

test('a quiet group gives notice, closes after three days and comes back on Restore; kept, working and talking groups stay, and a resolved one closes after a day', async () => {
  const h = await household();
  const quiet = h.group(),
    kept = h.group(true),
    busy = h.group(),
    done = h.group();
  const closing = (id: string) => h.runtime.groupCloser.closing(h.get(id));
  const sweep = async () => (await h.runtime.groupCloser.sweep()).map((r) => [r.groupId, r.result]);
  const ask = async (groupId: string, words: string) => {
    await h.runtime.groupRunner.post({
      groupId,
      account: 'owner',
      content: `@${h.name} ${words}`,
      requestId: randomUUID(),
    });
    await h.settle(() => {
      const chat = h.runtime.groups.backingChat(groupId, h.chef.id);
      return chat && h.runtime.store.latestRun(chat);
    });
    return h.runtime.groups.backingChat(groupId, h.chef.id)!;
  };
  await ask(busy, 'slow: plan a month');
  const doneChat = await ask(done, 'quick question');
  await h.settle(() => h.runtime.store.latestRun(doneChat)!.status === 'completed');
  h.age(busy, 10 * DAY);
  h.age(kept, 30 * DAY);
  assert.equal(closing(quiet), null, 'a new group gets no notice');
  h.age(quiet, DAY + 60_000);
  assert.equal(closing(quiet)!.reason, 'quiet');
  h.age(quiet, 3 * DAY - 60_000);
  h.runtime.store.db
    .prepare('UPDATE conversation_life SET resolved=1 WHERE chatId=?')
    .run(doneChat);
  assert.deepEqual(await sweep(), [], 'nothing closes early, while working or when kept');
  assert.equal(closing(done)!.reason, 'resolved');
  h.age(quiet, 3 * DAY + 60_000);
  const resolvedAt = (ago: number) =>
    h.runtime.store.db
      .prepare('UPDATE groups SET resolvedAt=? WHERE id=?')
      .run(Date.now() - ago, done);
  resolvedAt(DAY - 60_000);
  assert.deepEqual(await sweep(), [[quiet, 'archived']]);
  await assert.rejects(
    h.runtime.groupRunner.post({ groupId: quiet, account: B, content: 'hello?', requestId: 'x' }),
    /tidied\. Restore it/,
  );
  h.runtime.groupCloser.restore(B, quiet, () => 'Naledi');
  assert.equal(closing(quiet), null, 'a restored group starts its clock again');
  resolvedAt(DAY + 60_000);
  await h.runtime.groupRunner.post({
    groupId: done,
    account: 'owner',
    content: 'one more thing',
    requestId: randomUUID(),
  });
  assert.equal(h.get(done).resolvedAt, null);
  assert.deepEqual(await sweep(), [], 'a new message starts the day again');
  assert.deepEqual(
    [quiet, kept, busy, done].map((id) => h.get(id).archivedAt),
    [null, null, null, null],
  );
  h.runtime.store.db
    .prepare('UPDATE conversation_life SET resolved=1 WHERE chatId=?')
    .run(doneChat);
  await sweep();
  resolvedAt(DAY + 60_000);
  assert.deepEqual(await sweep(), [[done, 'archived']], 'a day after it was resolved');
});

test('a failed closing pass keeps the group open for the next sweep, which keeps its learning and goes on past a group deleted meanwhile', async () => {
  const h = await household();
  const first = h.group(),
    gone = h.group();
  await h.runtime.groupRunner.post({
    groupId: first,
    account: 'owner',
    content: `@${h.name} plan lunches`,
    requestId: 'm1',
  });
  await h.settle(() => {
    const chat = h.runtime.groups.backingChat(first, h.chef.id);
    return chat && h.runtime.store.latestRun(chat)?.status === 'completed';
  });
  h.age(first, 3 * DAY + 60_000);
  h.state.failDream = true;
  assert.deepEqual(
    (await h.runtime.groupCloser.sweep()).map((r) => [r.groupId, r.result]),
    [[first, 'retry']],
  );
  assert.equal(h.get(first).archivedAt, null, 'never archived without its learning');
  assert.match(h.get(first).closeError!, /will try again/);
  h.state.failDream = false;
  h.age(gone, 3 * DAY + 60_000);
  h.state.onDream = () => {
    h.runtime.store.db.prepare('DELETE FROM groups WHERE id=?').run(gone);
  };
  assert.deepEqual(
    (await h.runtime.groupCloser.sweep()).map((r) => [r.groupId, r.result]),
    [[first, 'archived']],
  );
  assert.equal(h.get(first).closeError, null);
  const backing = h.runtime.groups.backingChat(first, h.chef.id)!;
  const [note, ...others] = h.runtime.knowledge
    .records()
    .filter((row) => row.sources.some((source) => source.chatId === backing));
  assert.equal(note?.title, 'Mum’s allergy', 'what mattered in the group was kept, from the group');
  assert.deepEqual(others, []);
  const theirs = await h.runtime.createChat(h.chef.id, 'Naledi’s own', null, B);
  const usable = () => h.runtime.knowledge.search(h.chef.id, '', { scope: { chatId: theirs.id } });
  assert.equal(usable().length, 1);
  await h.runtime.groupRunner.removePerson(B, first, B);
  assert.equal(usable().length, 0, 'the learning stays with the group’s members');
});
