import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRuntime } from '../../server/runtime/compose.ts';
import { initializeGroupSchema } from '../../server/groups/group-schema.ts';
import { MODEL_CHOICES, scriptedModels } from '../fixtures/scripted-models.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { Person } from '../../server/access/index.ts';

const B = 'account:b-account';
const CANARY = 'GROUP_DESK_CANARY the rota changes on Friday';

async function setup(t: TestContext) {
  const { models } = scriptedModels(() => ({ text: 'Done.' }));
  const dir = await mkdtemp(join(tmpdir(), 'botroom-group-desk-'));
  const runtime = await createRuntime(dir, {
    models,
    modelChoices: MODEL_CHOICES,
  });
  runtime.setPeople(() => [
    fake<Person>({ key: 'owner', name: 'BK' }),
    fake<Person>({ key: B, name: 'Naledi' }),
  ]);
  t.after(async () => {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const bot = runtime.createBot({ name: 'Helper' });
  runtime.store.db
    .prepare("INSERT INTO bot_shares VALUES (?,?,'owner',?)")
    .run(bot.id, B, Date.now());
  const room = runtime.groupRunner.create({
    account: 'owner',
    name: 'Household',
    people: [B],
    botIds: [bot.id],
    persistent: true,
    actionId: randomUUID(),
  });
  const talk = async () => {
    await runtime.groupRunner.post({
      groupId: room.id,
      account: 'owner',
      content: `@Helper ${CANARY}`,
      requestId: randomUUID(),
    });
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      const chat = runtime.groups.backingChat(room.id, bot.id);
      if (chat && runtime.store.latestRun(chat) && !runtime.store.run(chat)) return chat;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.fail('the bot did not answer in the room');
  };
  return { runtime, bot, room, talk };
}

test('a group thread is a group desk on threads and never the bot’s private desk', async (t) => {
  const { runtime, bot, room, talk } = await setup(t);
  const privateDesk = await runtime.desks.ensure(bot.id, 'owner');
  const groupChat = await talk();
  const db = runtime.store.db;

  assert.notEqual(groupChat, privateDesk.id);
  const thread = runtime.store.thread(groupChat)!;
  assert.deepEqual(
    [thread.botId, thread.kind, thread.audience],
    [bot.id, 'group', `group:${room.id}`],
  );
  assert.equal(runtime.store.deskFor(bot.id, 'account:owner')!.id, privateDesk.id);
  assert.equal(runtime.store.deskFor(bot.id, `group:${room.id}`), null);
  assert.equal(runtime.groups.groupOfChat(groupChat), room.id);
  assert.equal(runtime.groups.groupOfChat(privateDesk.id), null);
  assert.deepEqual(
    runtime.groups.chatsOf(room.id).map((row) => [row.botId, row.chatId]),
    [[bot.id, groupChat]],
  );
  const deskIds = (
    db.prepare("SELECT chatId FROM threads WHERE kind='desk'").all() as {
      chatId: string;
    }[]
  ).map((row) => row.chatId);
  assert.deepEqual(deskIds, [privateDesk.id]);

  const seenIn = (chatId: string) =>
    JSON.stringify([
      db.prepare('SELECT payloadJson FROM journal_entries WHERE chatId=?').all(chatId),
      db.prepare('SELECT * FROM chats WHERE id=?').all(chatId),
    ]);
  assert.ok(
    !seenIn(privateDesk.id).includes('GROUP_DESK_CANARY'),
    'no group turn reaches the private desk',
  );
  assert.equal(
    db.prepare('SELECT COUNT(*) AS n FROM journal_entries WHERE chatId=?').get(groupChat)!.n,
    0,
    'the group thread keeps no private journal',
  );
  assert.equal(
    db.prepare('SELECT COUNT(*) AS n FROM runs WHERE chatId=?').get(privateDesk.id)!.n,
    0,
    'the private desk ran nothing for the group',
  );
});

test('a bot has one desk in a group, and the desk goes when the bot is deleted', async (t) => {
  const { runtime, bot, room, talk } = await setup(t);
  const groupChat = await talk();
  const other = runtime.store.chat((await runtime.desks.ensure(bot.id, B)).id);
  assert.throws(() => runtime.groups.setBackingChat(room.id, bot.id, other.id));
  assert.equal(runtime.groups.backingChat(room.id, bot.id), groupChat);

  await runtime.deleteBot({ botId: bot.id, confirmName: bot.name, account: 'owner' });
  assert.equal(runtime.store.thread(groupChat), null);
  assert.deepEqual(runtime.groups.chatsOf(room.id), []);
  assert.ok(runtime.groups.get(room.id), 'the room and its members stay');
});

test('an earlier group_bot_chats row becomes a group desk and the table is dropped', async (t) => {
  const { runtime, bot, room } = await setup(t);
  const db = runtime.store.db;
  const chat = runtime.store.addChat(randomUUID(), bot.id, 'Group · Older');
  db.exec(
    'CREATE TABLE group_bot_chats (groupId TEXT NOT NULL, botId TEXT NOT NULL, chatId TEXT NOT NULL UNIQUE, PRIMARY KEY(groupId, botId))',
  );
  db.prepare('INSERT INTO group_bot_chats VALUES (?,?,?)').run(room.id, bot.id, chat.id);
  initializeGroupSchema(db);
  initializeGroupSchema(db);
  assert.equal(runtime.groups.backingChat(room.id, bot.id), chat.id);
  assert.equal(runtime.groups.groupOfChat(chat.id), room.id);
  assert.equal(
    db.prepare("SELECT 1 FROM sqlite_master WHERE name='group_bot_chats'").get(),
    undefined,
  );
});
