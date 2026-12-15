import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { MODEL_CHOICES, scriptedModels } from '../fixtures/scripted-models.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { Access, Person } from '../../server/access/index.ts';

const B = 'account:b-account';
const ACCOUNTS: Record<string, string> = { bk: 'owner', 'b-account': B };

type Seen = { input: string; raw: string };
type WindowBody = {
  runId: string;
  askedBy: string | null;
  total: number;
  shown: { id: string; toBot: boolean; author: string; text: string }[];
  leftOut: { id: string }[];
  leftOutCount: number;
  memory: { allowed: { id: string; title: string }[]; withheld: string[] };
};

async function setup(t: TestContext) {
  const seen: Seen[] = [];
  const { models } = scriptedModels(() => ({ text: 'Done.' }));
  const stream = models.streamSimple.bind(models);
  models.streamSimple = (model, context, options) => {
    const last = context.messages.findLast((message) => message.role === 'user');
    const input =
      typeof last?.content === 'string'
        ? last.content
        : (last?.content ?? []).map((part) => ('text' in part ? part.text : '')).join('');
    seen.push({ input, raw: JSON.stringify(context) });
    return stream(model, context, options);
  };
  const dir = await mkdtemp(join(tmpdir(), 'botroom-group-window-'));
  const runtime = await createRuntime(dir, {
    models,
    modelChoices: MODEL_CHOICES,
  });
  runtime.setPeople(() => [
    fake<Person>({ key: 'owner', name: 'BK' }),
    fake<Person>({ key: B, name: 'Naledi' }),
  ]);
  const access = fake<Access>({
    identity: async (headers) => ({
      accountId: (headers as Record<string, string>)['x-test-account'],
      context: 'ctx',
      owner: (headers as Record<string, string>)['x-test-account'] === 'bk',
    }),
    people: () => [
      { key: 'owner', name: 'BK' },
      { key: B, name: 'Naledi' },
    ],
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
  const open = (who: string, groupId: string, runId: string) =>
    fetch(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/groups/${groupId}/windows/${encodeURIComponent(runId)}`,
      { headers: { 'x-test-account': who } },
    );
  const bot = runtime.createBot({ name: 'Helper' });
  runtime.store.db
    .prepare("INSERT INTO bot_shares VALUES (?,?,'owner',?)")
    .run(bot.id, B, Date.now());
  const group = (name: string) =>
    runtime.groupRunner.create({
      account: 'owner',
      name,
      people: [B],
      botIds: [bot.id],
      persistent: true,
      actionId: randomUUID(),
    });
  const say = (groupId: string, who: 'owner' | typeof B, content: string) =>
    runtime.groupRunner.post({ groupId, account: who, content, requestId: randomUUID() });
  const replies = async (groupId: string) =>
    (await runtime.groupRunner.transcript(groupId, 'owner')).items.filter(
      (item: { kind: string }) => item.kind === 'bot',
    ) as { id: string; runId: string | null; windowed?: true; body: string }[];
  const reply = async (groupId: string, count: number) => {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      const found = await replies(groupId);
      const chat = runtime.groups.backingChat(groupId, bot.id);
      if (found.length >= count && chat && !runtime.store.run(chat)) return found.at(-1)!;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.fail('the bot did not reply');
  };
  return { runtime, seen, bot, group, say, reply, replies, open };
}

test('a bot reply keeps the window it was given, and every member can open it', async (t) => {
  const { runtime, seen, bot, group, say, reply, open } = await setup(t);
  const room = group('Household');
  await say(room.id, 'owner', '@Helper hello');
  await reply(room.id, 1);
  const chatId = runtime.groups.backingChat(room.id, bot.id)!;
  runtime.aboutYou.add('owner', { text: 'ABOUT_YOU_CANARY: my passport is in the safe.' });
  runtime.knowledge.save(bot.id, {
    note: { title: 'Private household note', body: 'PRIVATE_NOTE_CANARY household rota.' },
  });
  runtime.knowledge.save(
    bot.id,
    { note: { title: 'Household rota', body: 'GROUP_NOTE household rota is shared.' } },
    [{ chatId, entryId: 'm1', timestamp: Date.now() }],
  );
  for (let i = 1; i <= 45; i++) await say(room.id, i % 2 ? 'owner' : B, `filler ${i}`);
  await say(room.id, B, '@Helper plan the household week');
  const answer = await reply(room.id, 2);
  assert.equal(answer.windowed, true, 'the reply says a window was kept');

  const turn = seen.findLast((call) => call.input.includes('plan the household week'))!;
  const sent = turn.input.split('\n').filter((line) => /^\[[^\]]+ · [^\]]+\] /.test(line));
  assert.match(turn.input, /46 messages, 40 shown, 6 left out/);

  const asked = await open('b-account', room.id, answer.runId!);
  assert.equal(asked.status, 200);
  const { data } = (await asked.json()) as { data: WindowBody };
  assert.equal(data.total, 46);
  assert.equal(data.shown.length, 40);
  assert.equal(data.leftOutCount, 6);
  assert.equal(data.leftOut.length, 6);
  assert.equal(data.askedBy, 'Naledi');
  assert.deepEqual(
    data.shown.map((row) => row.text),
    sent.map((line) => line.replace(/^\[[^\]]*\] /, '')),
    'the view lists exactly the lines the bot was sent',
  );
  assert.equal(data.shown.at(-1)!.toBot, true);
  assert.equal(data.shown.at(-1)!.author, 'Naledi');
  assert.deepEqual(
    data.memory.allowed.map((note) => note.title),
    ['Household rota'],
  );
  assert.ok(data.memory.withheld.includes('About you'));

  await say(room.id, 'owner', 'a later line');
  await say(room.id, B, '@Helper and the household weekend');
  await reply(room.id, 3);
  const owner = await open('bk', room.id, answer.runId!);
  assert.equal(owner.status, 200, 'the other member reads the same window');
  assert.deepEqual(
    ((await owner.json()) as { data: WindowBody }).data,
    data,
    'a later reply leaves the window of an earlier one as it was',
  );
  assert.equal(
    (await open('c-account', room.id, answer.runId!)).status,
    404,
    'a person outside the group reads nothing',
  );
  assert.equal((await open('bk', room.id, 'no-such-run')).status, 404);
  const reading = runtime.groupRunner.window(room.id, B, answer.runId!);
  runtime.groups.removeMember(room.id, B);
  await assert.rejects(
    reading,
    { status: 404, message: 'Group not found.' },
    'a person removed while the group is being read gets nothing',
  );
  const other = group('Elsewhere');
  assert.equal(
    (await open('bk', other.id, answer.runId!)).status,
    404,
    'a run is only readable in the group it ran in',
  );

  for (const call of seen) {
    for (const canary of ['ABOUT_YOU_CANARY', 'PRIVATE_NOTE_CANARY'])
      assert.ok(!call.raw.includes(canary), `${canary} never reaches a group prompt`);
  }
  assert.ok(
    seen
      .findLast((call) => call.input.includes('plan the household week'))!
      .raw.includes('GROUP_NOTE'),
    'a note everyone in the room can see does load',
  );
});

test('private memory is excluded from a group chat and loads in the private desk', async (t) => {
  const { runtime, bot, group, say, reply } = await setup(t);
  const room = group('Household');
  await say(room.id, 'owner', '@Helper hello');
  await reply(room.id, 1);
  const chatId = runtime.groups.backingChat(room.id, bot.id)!;
  const desk = await runtime.desks.ensure(bot.id, 'owner');
  const now = Date.now();
  runtime.store.db
    .prepare(
      "INSERT INTO constraints(id,botId,account,text,kind,source,status,revision,created,updated) VALUES (?,?,?,?,?,?,'active',1,?,?)",
    )
    .run('c1', bot.id, 'owner', 'CONSTRAINT_CANARY', 'do_not', 'person', now, now);
  runtime.aboutYou.add('owner', { text: 'ABOUT_YOU_CANARY: my passport is in the safe.' });
  runtime.knowledge.save(bot.id, {
    note: { title: 'Private household note', body: 'PRIVATE_NOTE_CANARY household rota.' },
  });

  assert.equal(runtime.aboutYou.applies(desk.id, 'owner').used, true);
  assert.deepEqual(runtime.aboutYou.applies(chatId, 'owner'), { used: false, reason: 'group' });
  assert.match(runtime.constraints.context(desk.id, 'owner') ?? '', /CONSTRAINT_CANARY/);
  assert.equal(runtime.constraints.context(chatId, 'owner'), null);
  const titles = (scope: string) =>
    runtime.knowledge.search(bot.id, 'household', { scope: { chatId: scope } }).map((n) => n.title);
  assert.deepEqual(titles(desk.id), ['Private household note']);
  assert.deepEqual(titles(chatId), []);
});
