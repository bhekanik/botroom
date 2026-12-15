import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { household, settled, randomUUID } from '../support/message-actions-fixture.ts';
import {
  SAVED_FILE_MAX_BYTES,
  SAVED_FILES_PER_ACCOUNT,
} from '../../server/conversation/saved-files.ts';
import { isPublicAddress } from '../../server/tools/media-proxy.ts';
import { fakeImageHost, IMAGE_HOST } from '../support/media-fixture.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';

type House = Awaited<ReturnType<typeof household>> & {
  host: Awaited<ReturnType<typeof fakeImageHost>>;
};
type Client = House['owner'];

const B = 'account:b-account';
const cleanups: (() => unknown)[] = [];
let shared: Promise<House> | undefined;
const house = () =>
  (shared ??= (async () => {
    const host = await fakeImageHost();
    cleanups.push(() => host.close());
    const h = await household(
      fake<TestContext>({ after: (cleanup) => cleanups.push(cleanup as () => Promise<void>) }),
      {
        media: {
          tls: { ca: host.cert },
          resolve: () => [{ address: '127.0.0.1', family: 4 }],
          isPublic: (address) => address === '127.0.0.1' || isPublicAddress(address),
        },
      },
    );
    return { ...h, host };
  })());
after(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
});
const botAndChat = async (h: House, account = 'owner') => {
  const bot = h.runtime.createBot(
    { name: `Bot${randomUUID().slice(0, 4)}`, provider: 'openai', model: 'gpt-6-luna' },
    account,
  );
  return { bot, chat: await h.runtime.createChat(bot.id, 'Notes', null, account) };
};
const say = async (h: House, chat: { id: string }, text: string) => {
  await h.send('owner', chat.id, text);
  await settled(h, chat.id);
};
const entriesOf = async (h: House, id: string) => (await h.runtime.monitor(id)).entries;
const reply = async (h: House, chatId: string, nth = 0) =>
  (await entriesOf(h, chatId)).filter((e) =>
    e.model?.some((m) => m.role === 'assistant' && !m.errorMessage),
  )[nth];
const saveMemory = (
  client: Client,
  chatId: string,
  entryId: unknown,
  note: unknown,
  extra: object = {},
) =>
  client.post(`/api/v1/chats/${chatId}/knowledge/notes`, { source: { entryId }, note, ...extra });
const library = (client: Client, botId: string) => client.get(`/api/artifacts?bot=${botId}`);
const saveFile = (client: Client, body: object) =>
  client.post('/api/artifacts/save', { actionId: randomUUID(), ...body });

test('Save as memory records the message as the note’s source, so the audience filter applies', async () => {
  const h = await house();
  const { bot, chat } = await botAndChat(h);
  await say(h, chat, 'hello');
  const at = (await reply(h, chat.id))!.id;
  const saved = await saveMemory(h.owner, chat.id, at, {
    title: 'Greeting',
    body: 'The bot says hi.',
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(
    saved.body.data.sources.map((s: { chatId: string; entryId: string | number }) => [
      s.chatId,
      s.entryId,
    ]),
    [[chat.id, at]],
  );
  const note = h.runtime.knowledge.read(bot.id, saved.body.data.id);
  assert.equal(note.title, 'Greeting');
  assert.equal(
    h.runtime.privacy.notePermitted(note as typeof note & { botId: string }, { account: 'owner' }),
    true,
  );
  assert.equal(
    h.runtime.privacy.notePermitted(note as typeof note & { botId: string }, { account: B }),
    false,
  );
  const twice = await saveMemory(h.owner, chat.id, at, { title: 'Greeting again', body: 'Same.' });
  assert.equal(twice.status, 400);
  assert.match(twice.body.error.message, /Existing knowledge/);
  assert.equal(h.runtime.knowledge.search(bot.id, '', { scope: { account: 'owner' } }).length, 1);
});

test('Save as memory refuses what the memory rules refuse', async () => {
  const h = await house();
  const { bot, chat } = await botAndChat(h);
  await say(h, chat, 'hello');
  const at = (await reply(h, chat.id))!.id;
  assert.equal(
    (await saveMemory(h.owner, chat.id, 999999, { title: 'x', body: 'y' })).status,
    400,
    'a message that isn’t in the chat',
  );
  assert.equal(
    (
      await saveMemory(h.owner, chat.id, at, {
        title: 'k',
        body: 'api_key = sk-abcdefghijklmnopqrstuvwxyz',
      })
    ).status,
    400,
    'credentials are not memory',
  );
  assert.equal((await saveMemory(h.owner, chat.id, at, { title: '', body: 'y' })).status, 400);
  assert.equal(
    (
      await h.owner.post(`/api/v1/chats/${chat.id}/knowledge/notes`, {
        source: { entryId: at, chatId: 'other' },
        note: { title: 'x', body: 'y' },
      })
    ).status,
    400,
    'the source is the message of this chat only',
  );
  assert.equal(
    (
      await h.owner.post(`/api/v1/chats/${chat.id}/knowledge/notes`, {
        source: 'x',
        note: { title: 'x', body: 'y' },
      })
    ).status,
    400,
  );
  h.runtime.privacy.share({
    subject: 'bot',
    id: bot.id,
    person: B,
    shared: true,
    actor: 'owner',
    actionId: randomUUID(),
  });
  const theirs = await saveMemory(h.partner, chat.id, at, {
    title: 'Mine',
    body: 'Not theirs to write.',
  });
  assert.equal(theirs.status, 404, JSON.stringify(theirs.body));
  assert.equal(h.runtime.knowledge.search(bot.id, '', { scope: { account: 'owner' } }).length, 0);
});

test('Save to Library stores the text as a file in the bot’s Library, in the chat it came from', async () => {
  const h = await house();
  const { bot, chat } = await botAndChat(h);
  await say(h, chat, 'hello');
  const at = (await reply(h, chat.id))!.id;
  const first = await saveFile(h.owner, {
    chatId: chat.id,
    entryId: at,
    name: 'plan.md',
    text: '# Plan\n\nDo the thing.',
  });
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.equal(first.body.name, 'plan.md');
  const listed = (await library(h.owner, bot.id)).artifacts;
  assert.deepEqual(
    listed.map((a: { id: string; name: string; chatId: string; bytes: number }) => [
      a.id,
      a.name,
      a.chatId,
      a.bytes,
    ]),
    [[first.body.id, 'plan.md', chat.id, Buffer.byteLength('# Plan\n\nDo the thing.')]],
  );
  const download = await fetch(`${h.url}/api/v1/resources/artifact%3A${first.body.id}/content`, {
    headers: { 'x-test-account': 'bk' },
  });
  assert.equal(await download.text(), '# Plan\n\nDo the thing.');
  assert.deepEqual((await library(h.partner, bot.id)).artifacts ?? [], []);
  assert.equal(
    (
      await fetch(`${h.url}/api/v1/resources/artifact%3A${first.body.id}/content`, {
        headers: { 'x-test-account': 'b-account' },
      })
    ).status,
    404,
  );
});

test('saving the same action twice, even at once, stores one file; the limits and names hold', async () => {
  const h = await house();
  const { bot, chat } = await botAndChat(h);
  await say(h, chat, 'hello');
  const at = (await reply(h, chat.id))!.id;
  const actionId = randomUUID(),
    body = { chatId: chat.id, entryId: at, text: 'x', actionId };
  const [a, b] = await Promise.all([
    h.owner.post('/api/artifacts/save', body),
    h.owner.post('/api/artifacts/save', body),
  ]);
  assert.equal(a.body.id, b.body.id);
  assert.equal((await h.owner.post('/api/artifacts/save', body)).status, 201);
  assert.equal((await library(h.owner, bot.id)).artifacts.length, 1);
  assert.equal(
    (await saveFile(h.owner, { chatId: chat.id, entryId: at, text: '' })).status,
    400,
    'nothing to save',
  );
  assert.equal(
    (
      await saveFile(h.owner, {
        chatId: chat.id,
        entryId: at,
        text: 'y'.repeat(SAVED_FILE_MAX_BYTES + 1),
      })
    ).status,
    400,
    'too large',
  );
  assert.equal(
    (
      await saveFile(h.owner, {
        chatId: chat.id,
        entryId: at,
        text: '€'.repeat(SAVED_FILE_MAX_BYTES / 3 + 1),
      })
    ).status,
    400,
    'bytes, not characters',
  );
  assert.equal(
    (await saveFile(h.owner, { chatId: chat.id, entryId: 424242, text: 'x' })).status,
    400,
    'a message that isn’t there',
  );
  const named = await saveFile(h.owner, {
    chatId: chat.id,
    entryId: at,
    name: '../../etc/passwd',
    text: 'x',
  });
  assert.equal(named.body.name, 'etc-passwd.md', 'no path survives');
  const db = h.runtime.store.db;
  const insert = db.prepare('INSERT INTO artifact_saves VALUES (?,?,?,?,?,?)');
  for (let i = 0; i < SAVED_FILES_PER_ACCOUNT; i++)
    if (
      (
        db
          .prepare('SELECT COUNT(*) AS n FROM artifact_saves WHERE botId=? AND account=?')
          .get(bot.id, 'owner') as { n: number }
      ).n < SAVED_FILES_PER_ACCOUNT
    )
      insert.run(`filler-${i}`, bot.id, chat.id, '1', 'owner', `k${i}`);
  const full = await saveFile(h.owner, { chatId: chat.id, entryId: at, text: 'one more' });
  assert.equal(full.status, 400);
  assert.match(full.body.error, /saved 200 messages/);
  assert.equal(full.body.code, 'library_full', 'the app opens the Library from this');
});

const sharedBot = async () => {
  const h = await house();
  const { bot, chat } = await botAndChat(h);
  h.runtime.privacy.share({
    subject: 'bot',
    id: bot.id,
    person: B,
    shared: true,
    actor: 'owner',
    actionId: randomUUID(),
  });
  const theirChat = await h.runtime.createChat(bot.id, 'Theirs', null, B);
  await say(h, chat, 'hello');
  await h.send(B, theirChat.id, 'hi');
  await settled(h, theirChat.id);
  return {
    h,
    bot,
    chat,
    theirChat,
    at: (await reply(h, chat.id))!.id,
    theirAt: (await reply(h, theirChat.id))!.id,
  };
};
const remove = (client: Client, body: object) =>
  client.post('/api/artifacts/remove', { context: 'ctx', ...body });
const filler = (
  h: House,
  bot: { id: string },
  chat: { id: string },
  account: string,
  n: number,
) => {
  const db = h.runtime.store.db,
    insert = db.prepare('INSERT INTO artifact_saves VALUES (?,?,?,?,?,?)');
  for (let i = 0; i < n; i++)
    insert.run(`${account}-filler-${i}`, bot.id, chat.id, '1', account, `${account}-k${i}`);
};

test('one account filling its saves does not fill another account’s Library', async () => {
  const { h, bot, chat, theirChat, at, theirAt } = await sharedBot();
  filler(h, bot, theirChat, B, SAVED_FILES_PER_ACCOUNT);
  assert.equal(
    (await saveFile(h.partner, { chatId: theirChat.id, entryId: theirAt, text: 'x' })).status,
    400,
    'B is at its own limit',
  );
  const mine = await saveFile(h.owner, {
    chatId: chat.id,
    entryId: at,
    text: 'the owner can still save',
  });
  assert.equal(mine.status, 201, JSON.stringify(mine.body));
});

test('Remove deletes only the caller’s own save: the row and the bytes, nothing else', async () => {
  const { h, bot, chat, theirChat, at, theirAt } = await sharedBot();
  const db = h.runtime.store.db;
  const keep = (await saveFile(h.owner, { chatId: chat.id, entryId: at, text: 'keep' })).body;
  const mine = (await saveFile(h.owner, { chatId: chat.id, entryId: at, text: 'remove me' })).body;
  const theirs = (
    await saveFile(h.partner, { chatId: theirChat.id, entryId: theirAt, text: 'B file' })
  ).body;
  const before = {
    chats: (db.prepare('SELECT COUNT(*) AS n FROM chats').get() as { n: number }).n,
    bots: (db.prepare('SELECT COUNT(*) AS n FROM bots').get() as { n: number }).n,
  };
  const other = await remove(h.partner, { id: mine.id }),
    missing = await remove(h.partner, { id: randomUUID() });
  assert.deepEqual([other.status, other.body.removed], [missing.status, missing.body.removed]);
  assert.equal(other.body.removed, false);
  assert.equal(
    (db.prepare('SELECT COUNT(*) AS n FROM artifacts WHERE id=?').get(mine.id) as { n: number }).n,
    1,
    'still there',
  );
  const gone = await remove(h.owner, { id: mine.id });
  assert.deepEqual([gone.status, gone.body], [200, { id: mine.id, removed: true }]);
  assert.equal(
    (db.prepare('SELECT COUNT(*) AS n FROM artifacts WHERE id=?').get(mine.id) as { n: number }).n,
    0,
    'the bytes are gone',
  );
  assert.equal(
    (
      db.prepare('SELECT COUNT(*) AS n FROM artifact_saves WHERE artifactId=?').get(mine.id) as {
        n: number;
      }
    ).n,
    0,
  );
  assert.deepEqual(
    (await library(h.owner, bot.id)).artifacts.map((a: { id: string }) => a.id).sort(),
    [keep.id].sort(),
    'the owner sees only the other save; B’s is B’s',
  );
  assert.equal(
    (await library(h.partner, bot.id)).artifacts.some((a: { id: string }) => a.id === theirs.id),
    true,
  );
  assert.deepEqual(before, {
    chats: (db.prepare('SELECT COUNT(*) AS n FROM chats').get() as { n: number }).n,
    bots: (db.prepare('SELECT COUNT(*) AS n FROM bots').get() as { n: number }).n,
  });
  const again = await remove(h.owner, { id: mine.id });
  assert.deepEqual([again.status, again.body], [200, { id: mine.id, removed: false }]);
  assert.equal(
    (
      await fetch(`${h.url}/api/v1/resources/artifact%3A${mine.id}/content`, {
        headers: { 'x-test-account': 'bk' },
      })
    ).status,
    404,
  );
});

test('Save picture to Library keeps a signed reply image’s bytes; an unsigned one or one mixed with text is refused (D-UI-296)', async () => {
  const h = await house(),
    host = h.host;
  const { bot, chat } = await botAndChat(h);
  await say(h, chat, 'hello');
  const at = (await reply(h, chat.id))!.id;
  const url = `https://${IMAGE_HOST}:${host.port}/heron.png`;
  const saved = await saveFile(h.owner, {
    chatId: chat.id,
    entryId: at,
    image: { url, signature: h.runtime.media.sign(url) },
  });
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  assert.equal(saved.body.name, 'image.png');
  const listed = (await library(h.owner, bot.id)).artifacts.find(
    (a: { id: string }) => a.id === saved.body.id,
  );
  assert.ok(listed && listed.bytes > 100);
  const download = await fetch(`${h.url}/api/v1/resources/artifact%3A${saved.body.id}/content`, {
    headers: { 'x-test-account': 'bk' },
  });
  assert.equal(
    Buffer.from(await download.arrayBuffer())
      .subarray(1, 4)
      .toString('latin1'),
    'PNG',
  );
  assert.equal(
    (await saveFile(h.owner, { chatId: chat.id, entryId: at, image: { url, signature: 'forged' } }))
      .status,
    403,
  );
  assert.equal(
    (
      await saveFile(h.owner, {
        chatId: chat.id,
        entryId: at,
        text: 'x',
        image: { url, signature: h.runtime.media.sign(url) },
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await saveFile(h.owner, {
        chatId: chat.id,
        entryId: at,
        image: { url, signature: h.runtime.media.sign(url), extra: 1 },
      })
    ).status,
    400,
  );
});
