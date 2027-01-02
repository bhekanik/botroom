import { defaultViewEntries } from '../../server/conversation/index.ts';
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  household,
  settled,
  randomUUID,
  until,
  ctx,
  inputs,
} from '../support/message-actions-fixture.ts';
import { parseLibraryList } from '../../contracts/generated/client.generated.mjs';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';

type Household = Awaited<ReturnType<typeof household>>;
type Client = Household['owner'];
type Placement = Parameters<Household['runtime']['cloud']['placeFile']>[0] & {
  file: { name: string; bytes: Buffer; hash: string };
  assertCurrent(): void;
};

let h: Household;
const cleanups: (() => unknown)[] = [];
before(async () => {
  h = await household(
    fake<TestContext>({
      after: ((fn: () => unknown) => cleanups.push(fn)) as TestContext['after'],
    }),
  );
});
after(async () => {
  for (const fn of cleanups) await fn();
});

const SHEET = 'https://docs.google.com/spreadsheets/d/1AbCdEf/edit?usp=sharing';
const CANONICAL = 'https://docs.google.com/spreadsheets/d/1AbCdEf';
const REPLY =
  'Here it is: [Household budget 2026–28](docs.google.com/spreadsheets/d/1AbCdEf/edit).';

const botAndChat = async (h: Household, account = 'owner', title = 'Budget') => {
  const bot = h.runtime.createBot(
    { name: `Bot${randomUUID().slice(0, 4)}`, provider: 'openai', model: 'gpt-6-sol' },
    account,
  );
  return { bot, chat: await h.runtime.createChat(bot.id, title, null, account) };
};
const library = async (client: Client, botId: string) =>
  (await client.get(`/api/artifacts?bot=${botId}`)).artifacts.filter(
    (a: { kind: string }) => a.kind === 'link',
  );
const findThenReply = (
  h: Household,
  { found = SHEET, reply = REPLY }: { found?: string; reply?: string } = {},
) => {
  h.script.current = (call) =>
    call.step === 0
      ? {
          tool: [
            'remember',
            {
              note: {
                title: `Budget sheet ${randomUUID()}`,
                body: `Search result: ${found} (${randomUUID()})`,
              },
            },
          ],
        }
      : { text: reply };
};
const turn = async (
  h: Household,
  chat: { id: string },
  text = 'find my budget',
  account = 'owner',
) => {
  await h.send(account, chat.id, text);
  await settled(h, chat.id);
  await h.runtime.libraryCollected(chat.id);
};

test('a removed file stays removed on auto-add; the explicit tool brings it back', async () => {
  const { bot, chat } = await botAndChat(h);
  findThenReply(h);
  await turn(h, chat);
  const [entry] = await library(h.owner, bot.id);
  const removed = await h.owner.post('/api/artifacts/remove', { id: entry.id, context: 'ctx' });
  assert.deepEqual(removed.body, { id: entry.id, removed: true });
  assert.deepEqual(
    (await h.owner.post('/api/artifacts/remove', { id: entry.id, context: 'ctx' })).body,
    { id: entry.id, removed: false },
    'a repeat is harmless',
  );
  findThenReply(h);
  await turn(h, chat);
  assert.deepEqual(await library(h.owner, bot.id), [], 'the same reply again does not re-add it');
  h.script.current = (call) =>
    call.step === 0
      ? { tool: ['save_to_library', { name: 'Budget (kept)', url: SHEET }] }
      : { text: 'Saved to your Library.' };
  await turn(h, chat, 'please keep that sheet');
  const back = await library(h.owner, bot.id);
  assert.deepEqual(
    back.map((e: { id: string; name: string; url: string }) => [e.id, e.name, e.url]),
    [[entry.id, 'Budget (kept)', CANONICAL]],
  );
});

test('another account can’t see or remove the entry', async () => {
  const { bot, chat } = await botAndChat(h);
  findThenReply(h);
  await turn(h, chat);
  const [entry] = await library(h.owner, bot.id);
  h.runtime.privacy.share({
    subject: 'bot',
    id: bot.id,
    person: 'account:b-account',
    shared: true,
    actor: 'owner',
    actionId: 'share-bot',
  });
  assert.deepEqual(await library(h.partner, bot.id), []);
  assert.deepEqual(
    (await h.partner.post('/api/artifacts/remove', { id: entry.id, context: 'ctx' })).body,
    { id: entry.id, removed: false },
  );
  assert.equal((await library(h.owner, bot.id)).length, 1);
});

const jobFile = (
  h: Household,
  bot: { id: string },
  chat: { id: string },
  requester: string,
  name = 'report.csv',
) => {
  const db = h.runtime.store.db,
    job = randomUUID(),
    id = randomUUID(),
    at = Date.now();
  db.prepare(
    "INSERT INTO execution_jobs(id,requestKey,botId,chatId,input,requirements,status,reason,deadline,created,updated,principals,requester) VALUES (?,?,?,?,'{}','[]','completed','',?,?,?,'[]',?)",
  ).run(job, `test-${job}`, bot.id, chat.id, at + 60_000, at, at, requester);
  db.prepare('INSERT INTO artifacts VALUES (?,?,?,?,?,?,?)').run(
    id,
    job,
    name,
    3,
    'h',
    Buffer.from('a,b'),
    at,
  );
  return id;
};
const files = async (client: Client, botId: string) =>
  (await client.get(`/api/artifacts?bot=${botId}`)).artifacts.filter(
    (a: { kind: string }) => a.kind !== 'link',
  );

test('a computer path saves for its requester, stays private after sharing, and discards a result after Stop', async () => {
  const { bot, chat } = await botAndChat(h);
  const original = h.runtime.cloud.readFile;
  const bytes = Buffer.from('<script>not an app page</script>');
  const file = {
    name: 'report.html',
    bytes,
    hash: createHash('sha256').update(bytes).digest('hex'),
  };
  h.runtime.cloud.readFile = async (input) => {
    assert.equal(input.chatId, chat.id);
    assert.equal(input.account, 'owner');
    return file;
  };
  h.script.current = (call) =>
    call.step === 0
      ? {
          tool: [
            'save_to_library',
            { name: 'Report', path: 'report.html', jobId: 'synthetic-computer' },
          ],
        }
      : { text: 'The file is in your Library.' };
  try {
    await turn(h, chat, 'save the report from your computer');
    const [saved] = await files(h.owner, bot.id);
    assert.ok(saved, JSON.stringify(await h.runtime.monitor(chat.id)));
    assert.equal(saved.name, 'report.html');
    assert.equal(saved.hash, file.hash);
    assert.equal(saved.inputEntryId, String((await inputs(h, chat.id)).at(-1)!.id));
    assert.equal(
      (
        (await h.runtime.snapshot(chat.id, 'owner')).artifacts.find(
          (row) => row.id === saved.id,
        ) as { inputEntryId: string | null }
      ).inputEntryId,
      saved.inputEntryId,
    );
    const url = `${h.url}/api/v1/resources/artifact%3A${saved.id}/content`;
    const response = await fetch(url, { headers: { 'x-test-account': 'bk' } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/octet-stream');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
    const originalScript = h.script.current;
    h.script.current = (call) =>
      call.step === 0
        ? { tool: ['save_to_library', { name: saved.name, artifactId: saved.id }] }
        : { text: 'Here is the file.' };
    await turn(h, chat, 'Give me the actual document');
    const delivered = defaultViewEntries((await h.runtime.monitor(chat.id)).entries ?? []);
    assert.ok(
      JSON.stringify(delivered).includes(
        JSON.stringify(JSON.stringify({ deliveredArtifactId: saved.id })),
      ),
      JSON.stringify(delivered).slice(-500),
    );
    assert.equal((await files(h.owner, bot.id)).length, 1);
    h.script.current = originalScript;
    h.runtime.privacy.share({
      subject: 'bot',
      id: bot.id,
      person: 'account:b-account',
      shared: true,
      actor: 'owner',
      actionId: randomUUID(),
    });
    assert.deepEqual(await files(h.partner, bot.id), []);
    assert.equal((await fetch(url, { headers: { 'x-test-account': 'b-account' } })).status, 404);
    assert.equal(
      (await h.runtime.snapshot(chat.id, 'account:b-account')).artifacts.some(
        (row) => row.id === saved.id,
      ),
      false,
    );
    await turn(h, chat, 'save another copy of the report');
    const sharedSaved = await files(h.owner, bot.id);
    assert.equal(sharedSaved.length, 2, JSON.stringify(await h.runtime.monitor(chat.id)));
    assert.deepEqual(await files(h.partner, bot.id), [], 'a new save stays requester-only too');
    for (const item of sharedSaved) {
      assert.equal(
        (
          await fetch(`${h.url}/api/v1/resources/artifact%3A${item.id}/content`, {
            headers: { 'x-test-account': 'b-account' },
          })
        ).status,
        404,
      );
    }

    const pendingChat = await h.runtime.createChat(bot.id, 'Delayed file', null, 'owner');
    let started = false,
      finish!: (value?: unknown) => void;
    h.runtime.cloud.readFile = async () => {
      started = true;
      await new Promise((resolve) => {
        finish = resolve;
      });
      return file;
    };
    const pending = turn(h, pendingChat, 'save the report').catch((error: unknown) => error);
    await until(() => started);
    assert.equal(started, true);
    const stopped = h.runtime.stop(pendingChat.id);
    finish();
    await stopped;
    await pending;
    assert.deepEqual(h.runtime.execution.artifacts(pendingChat.id), []);

    h.runtime.cloud.readFile = async () => file;
    const groupId = h.runtime.groupRunner.create(
      fake<Parameters<typeof h.runtime.groupRunner.create>[0]>({
        account: 'owner',
        people: ['account:b-account'],
        botIds: [bot.id],
        persistent: true,
        actionId: randomUUID(),
      }),
    ).id;
    await h.runtime.groupRunner.post({
      groupId,
      account: 'owner',
      content: 'Save the report for me',
      addressed: [bot.id],
      requestId: randomUUID(),
    });
    await until(() => h.runtime.groups.backingChat(groupId, bot.id));
    const backing = h.runtime.groups.backingChat(groupId, bot.id)!;
    await until(() => h.runtime.store.latestRun(backing)?.status === 'completed');
    const groupFile = (await files(h.owner, bot.id)).find(
      (row: { chatId: string }) => row.chatId === backing,
    );
    assert.ok(groupFile, JSON.stringify(await h.runtime.monitor(backing)));
    assert.deepEqual(
      await files(h.partner, bot.id),
      [],
      'group membership does not share the requester’s saved bytes',
    );
    assert.equal(
      (
        await fetch(`${h.url}/api/v1/resources/artifact%3A${groupFile.id}/content`, {
          headers: { 'x-test-account': 'b-account' },
        })
      ).status,
      404,
    );
  } finally {
    h.runtime.cloud.readFile = original;
  }
});

test('only a committed conversation attachment reaches the computer inbox, and deletion prevents a later copy', async () => {
  const { bot, chat } = await botAndChat(h),
    other = await h.runtime.createChat(bot.id, 'Other attachment', null, 'owner');
  const bytes = Buffer.from('PRIVATE_ATTACHMENT_SENTINEL');
  const upload = (chat: { id: string }) =>
    h.runtime.attachments.upload({
      chatId: chat.id,
      accountId: 'owner',
      id: randomUUID(),
      name: 'notes.txt',
      mime: 'text/plain',
      bytes,
    });
  const accepted = await upload(chat),
    draft = await upload(chat),
    foreign = await upload(other);
  const original = h.runtime.cloud.placeFile,
    placements: Placement[] = [];
  h.runtime.cloud.placeFile = async (input: Placement) => {
    input.assertCurrent();
    placements.push(input);
    return {
      path: `~/inbox/${input.file.name}`,
      bytes: input.file.bytes.length,
      hash: input.file.hash,
    };
  };
  const place = async (id: string) => {
    h.script.current = (call) =>
      call.step === 0
        ? { tool: ['attachment_place', { attachmentId: id, jobId: 'synthetic-computer' }] }
        : { text: 'The placement attempt ended.' };
    await turn(h, chat, 'Copy the selected attachment to your computer');
  };
  try {
    h.script.current = () => ({ text: 'Attachment received.' });
    await (
      await h.runtime.submit(chat.id, 'Keep this attachment', randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account: 'owner',
        attachmentIds: [accepted.id],
      })
    ).wait(ctx);
    await settled(h, chat.id);
    await place(accepted.id);
    assert.equal(placements.length, 1, JSON.stringify(await h.runtime.monitor(chat.id)));
    assert.deepEqual(placements[0]!.file.bytes, bytes);
    assert.equal(placements[0]!.file.name, `${accepted.id}-notes.txt`);
    await place(draft.id);
    await place(foreign.id);
    assert.equal(placements.length, 1, 'draft and foreign attachments never reach the adapter');
    const uncommitted = h.runtime.store.beginRun(chat.id, 'admission-only')!;
    h.runtime.attachments.admit(uncommitted, 'Not submitted to Pi', [draft.id], {
      provider: 'openai',
      model: 'gpt-6-luna',
    });
    h.runtime.store.finishRun(uncommitted.id, 'completed');
    await place(draft.id);
    assert.equal(
      placements.length,
      1,
      'an admission row without a committed submission grants no bytes',
    );
    await h.runtime.attachments.remove(chat.id, accepted.id);
    await place(accepted.id);
    assert.equal(placements.length, 1, 'a deleted source cannot be copied again');
  } finally {
    h.runtime.cloud.placeFile = original;
  }
});

test('a computer’s file can be removed from the Library by whoever asked for it: hidden for them, the bytes kept (D-UI-322)', async () => {
  const { bot, chat } = await botAndChat(h);
  const id = jobFile(h, bot, chat, 'owner');
  const [listed] = await files(h.owner, bot.id);
  assert.deepEqual(
    parseLibraryList((await h.owner.get(`/api/v1/bots/${bot.id}/library`)).data).artifacts,
    [listed],
  );
  assert.equal(listed.id, id);
  assert.equal(listed.mine, true, 'the requester is offered Remove');
  assert.equal(listed.kind, 'job', 'so the app says Remove hides it');
  h.runtime.privacy.share({
    subject: 'bot',
    id: bot.id,
    person: 'account:b-account',
    shared: true,
    actor: 'owner',
    actionId: 'share-bot-job',
  });
  assert.deepEqual(await files(h.partner, bot.id), []);
  assert.deepEqual((await h.partner.post('/api/artifacts/remove', { id, context: 'ctx' })).body, {
    id,
    removed: false,
  });
  assert.deepEqual((await h.owner.post('/api/artifacts/remove', { id, context: 'ctx' })).body, {
    id,
    removed: true,
  });
  assert.deepEqual(
    (await h.owner.post('/api/artifacts/remove', { id, context: 'ctx' })).body,
    { id, removed: false },
    'a repeat is harmless',
  );
  assert.deepEqual(await files(h.owner, bot.id), [], 'hidden for the owner');
  assert.equal(
    h.runtime.store.db.prepare('SELECT COUNT(*) AS n FROM artifacts WHERE id=?').get(id)!.n,
    1,
  );
  assert.equal(h.runtime.execution.artifacts(chat.id).length, 1);
});

test('a call summary saves a workbook without a computer and keeps it private after sharing', async () => {
  const { bot, chat } = await botAndChat(h);
  h.script.current = (call) =>
    call.step === 0
      ? {
          tool: [
            'save_to_library',
            {
              name: 'Plan',
              workbook: [
                {
                  name: 'Goals',
                  rows: [
                    ['Item', 'Count'],
                    ['Steps', 2],
                  ],
                },
              ],
            },
          ],
        }
      : { text: 'Saved the workbook.' };
  await h.runtime.postCallSummary({
    deskChatId: chat.id,
    account: 'owner',
    botId: bot.id,
    botName: bot.name,
    callId: randomUUID(),
    durationSec: 40,
    turns: [{ role: 'user', text: 'Create an Excel workbook for my plan.', at: Date.now() }],
  });
  const child = h.runtime.store.db.prepare('SELECT id FROM chats WHERE parentId=?').get(chat.id);
  assert.ok(child);
  await settled(h, String(child.id));
  const [saved] = await files(h.owner, bot.id);
  assert.ok(saved, JSON.stringify(await h.runtime.monitor(String(child.id))).slice(-2000));
  assert.equal(saved.name, 'Plan.xlsx');
  const url = `${h.url}/api/v1/resources/artifact%3A${saved.id}/content`;
  const response = await fetch(url, { headers: { 'x-test-account': 'bk' } });
  assert.equal(response.status, 200);
  assert.equal(
    Buffer.from(await response.arrayBuffer())
      .subarray(0, 4)
      .toString('hex'),
    '504b0304',
  );
  h.runtime.privacy.share({
    subject: 'bot',
    id: bot.id,
    person: 'account:b-account',
    shared: true,
    actor: 'owner',
    actionId: randomUUID(),
  });
  assert.deepEqual(await files(h.partner, bot.id), []);
  assert.equal((await fetch(url, { headers: { 'x-test-account': 'b-account' } })).status, 404);
});
