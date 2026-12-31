import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdtempSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createAccess } from '../../server/access/index.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import {
  CLEARED,
  PARTIAL,
  unclassifiedTables,
} from '../../server/conversation/conversation-clear.ts';
import { KEPT } from '../../server/store/conversation-kept-tables.ts';
import { ctx, LUNA, scripted, until } from '../support/message-actions-fixture.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { SQLInputValue } from 'node:sqlite';
import type { TestContext } from 'node:test';
import type { SystemMessage } from '@earendil-works/pi-ai';

import type { PolicyCard } from '../../server/policy/index.ts';
import type { RuntimeOptions } from '../../server/runtime/compose.ts';
import type { ModelCall, Script } from '../support/message-actions-fixture.ts';

type Auth = Record<string, string>;
type Household = Awaited<ReturnType<typeof household>>;
type Column = { name: string; type: string; notnull: number; pk: number };
type Ids = { chatId: string; runId: string };
type WithResolvers = PromiseConstructor & {
  withResolvers<T = void>(): {
    promise: Promise<T>;
    resolve(value: T): void;
    reject(reason?: unknown): void;
  };
};

const origin = 'http://localhost:4350';
const ownerLogin = 'owner@example.test';
const password = 'only-a-test-password-9274';
const cookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');

async function household(
  t: TestContext,
  {
    beforeAdmission,
    recapGenerate,
    dreamGenerate,
    clearSettleMs,
    compaction,
  }: Pick<
    RuntimeOptions,
    'beforeAdmission' | 'recapGenerate' | 'dreamGenerate' | 'clearSettleMs' | 'compaction'
  > = {},
) {
  const calls: ModelCall[] = [],
    contexts: string[] = [],
    offered: string[][] = [],
    plan: Script = { current: () => undefined };
  const dir = await mkdtemp(join(tmpdir(), 'botroom-clear-'));
  const models = scripted(calls, plan)!,
    stream = models.streamSimple;
  models.streamSimple = (model, context, options) => {
    contexts.push(JSON.stringify([context.systemPrompt, context.messages]));
    offered.push([
      ...(context.tools ?? []).map((tool) => tool.name),
      ...context.messages
        .flatMap((message) => (message as SystemMessage).toolsAdded ?? [])
        .map((tool) => tool.name),
    ]);
    return stream(model, context, options);
  };
  const runtime = await createRuntime(dir, {
    models,
    beforeAdmission,
    recapGenerate,
    dreamGenerate,
    clearSettleMs,
    ...(compaction ? { compaction } : {}),
    modelChoices: [LUNA],
  });
  const accessPath = join(mkdtempSync(join(tmpdir(), 'botroom-clear-access-')), 'access.sqlite');
  const access = await createAccess({
    path: accessPath,
    origin,
    secret: 'disposable-test-secret-0123456789abcdef',
    ownerLogin,
  });
  const server = createHttpServer(runtime, { access, publicOrigin: origin });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const opened: DatabaseSync[] = [];
  t.after(async () => {
    for (const db of opened) db.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await access.close();
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
    await rm(join(accessPath, '..'), { recursive: true, force: true });
  });
  const call = async (
    path: string,
    { json, auth = {}, method }: { json?: unknown; auth?: Auth; method?: string } = {},
  ) => {
    const response = await fetch(url + path, {
      method: method ?? (json === undefined ? 'GET' : 'POST'),
      headers: {
        ...(json === undefined ? {} : { 'content-type': 'application/json', origin }),
        ...auth,
      },
      ...(json === undefined ? {} : { body: JSON.stringify(json) }),
    });
    const text = await response.text();
    return {
      status: response.status,
      body:
        text && response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text,
    };
  };
  const owner = {
    cookie: cookies(
      await fetch(url + '/api/access/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin, 'tailscale-user-login': ownerLogin },
        body: JSON.stringify({ name: 'Alex', password }),
      }),
    ),
  };
  const invite = (
    await call('/api/access/invite', { json: { email: 'naledi@example.test' }, auth: owner })
  ).body;
  const naledi = {
    cookie: cookies(
      await fetch(url + '/api/access/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin },
        body: JSON.stringify({
          invite: new URL(invite.url).hash.slice(8),
          name: 'Naledi',
          password,
        }),
      }),
    ),
  };
  const naledikey = access.people().find((person) => person.name === 'Naledi')!.key;
  const token = async (input: object) => {
    const made = await call('/api/v1/tokens', {
      json: { name: 'curl', scopes: ['read', 'chat'], bots: null, days: 7, ...input },
      auth: owner,
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    return { authorization: `Bearer ${made.body.data.token}` };
  };
  const make = async (name: string, auth: Auth = owner) =>
    (await call('/api/v1/bots', { json: { name, instructions: `${name} helps.` }, auth })).body
      .data;
  const desk = async (botId: string, auth: Auth = owner) =>
    (await call('/api/v1/desks', { json: { botId }, auth })).body.data.chatId;
  const say = async (account: string, chatId: string, text: string) => {
    const result = await (
      await runtime.submit(chatId, text, randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account,
      })
    ).wait(ctx);
    const run = runtime.store.latestRun(chatId);
    if (runtime.store.thread(chatId)?.kind === 'desk' && result.status === 'done')
      await until(() => runtime.store.journalEntry(`reply-${run!.id}`));
    return result;
  };
  const clear = (botId: string, operationId: string = randomUUID(), auth: Auth = owner) =>
    call(`/api/v1/bots/${botId}/conversation/clear`, { json: { operationId }, auth });
  const pi = () => {
    const db = new DatabaseSync(join(dir, 'pi.sqlite'), { readOnly: true });
    opened.push(db);
    return db;
  };
  const piCount = (table: string, chatId: string) =>
    pi()
      .prepare(
        `SELECT COUNT(*) AS n FROM ${table} WHERE conversation_id = ?${table === 'entries' ? " AND json_extract(record,'$.kind') <> 'botroom.cleared'" : ''}`,
      )
      .get(chatId)!.n as number;
  const db = runtime.store.db;
  const count = (sql: string, ...args: SQLInputValue[]) =>
    db.prepare(sql).get(...args)!.n as number;
  const transcript = async (chatId: string, auth: Auth = owner) =>
    (await call(`/api/v1/chats/${chatId}/transcript`, { auth })).body.data;
  const texts = async (chatId: string) =>
    (await runtime.monitor(chatId)).entries
      .flatMap((entry) => entry.model ?? [])
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .map((m) =>
        typeof m.content === 'string'
          ? m.content
          : (m.content ?? [])
              .filter((part) => part.type === 'text')
              .map((part) => part.text)
              .join(''),
      )
      .filter(Boolean);
  return {
    dir,
    url,
    runtime,
    calls,
    contexts,
    offered,
    plan,
    call,
    owner,
    naledi,
    naledikey,
    token,
    make,
    desk,
    say,
    clear,
    pi,
    piCount,
    db,
    count,
    transcript,
    texts,
    access,
  };
}

test('the unclassified-table guard names every table that holds a chat or a run, and fails for one nobody classified', async (t) => {
  const h = await household(t);
  assert.deepEqual(
    unclassifiedTables(h.db),
    [],
    'every table that holds a chat or a run is cleared or kept, with a reason',
  );
  h.db.exec('CREATE TABLE future_notes(id TEXT PRIMARY KEY, chatId TEXT NOT NULL, body TEXT)');
  h.db.exec('CREATE TABLE future_runs(id TEXT PRIMARY KEY, rootRunId TEXT)');
  h.db.exec('CREATE TABLE future_settings(id TEXT PRIMARY KEY, botId TEXT)');
  assert.deepEqual(
    unclassifiedTables(h.db),
    ['future_notes', 'future_runs'],
    'a table with a chat or run column must be classified; one with only a bot is not this guard’s concern',
  );
});

test('a clear removes the transcript, journal, search hits, attachments and their bytes, and keeps the bot, memory, knowledge, schedule and work item; the bot then answers a new turn', async (t) => {
  const h = await household(t);
  const bot = await h.make('Butler');
  const chatId = await h.desk(bot.id);
  h.runtime.knowledge.save(bot.id, {
    note: {
      title: 'Levy receipt',
      body: 'The council wants the receipt by Friday.',
      type: 'fact',
      tags: [],
      links: [],
    },
  });
  h.runtime.knowledge.remember(bot.id, 'door code', 'four digits', [], 'owner');
  const schedule = h.runtime.automation.create(
    { chatId, prompt: 'Stretch', spec: { type: 'interval', minutes: 5 } },
    { reviewed: true, account: 'owner' },
  );
  h.db
    .prepare(
      "INSERT INTO schedule_occurrences(id,scheduleId,due,status,error) VALUES ('occ-1',?,1,'delivered',NULL)",
    )
    .run(schedule.id);
  h.db
    .prepare(
      "INSERT INTO work_items(id,botId,account,chatId,title,kind,status,doneWhen,nextAction,nextActionAt,waitingOn,authority,priority,evidence,dedupeKey,revision,source,created,updated,closed,lastRunId,lastOutcome) VALUES ('work-1',?,'owner',?,'Chase the council','task','open','Receipt filed',NULL,NULL,NULL,'[]',0,'asked in the conversation',NULL,1,'{}',1,1,NULL,NULL,NULL)",
    )
    .run(bot.id, chatId);

  const first = await h.say('owner', chatId, 'Please chase the zebracrossing receipt');
  assert.equal(first.status, 'done');
  const fileId = randomUUID();
  await h.runtime.attachments.upload({
    chatId,
    accountId: 'owner',
    id: fileId,
    name: 'receipt.txt',
    mime: 'text/plain',
    bytes: Buffer.from('zebracrossing receipt'),
  });
  const filePath = join(h.runtime.attachments.directory, fileId);
  assert.ok(existsSync(filePath));
  const reply = (await h.runtime.monitor(chatId)).entries.findLast((entry) =>
    (entry.model ?? []).some((message) => message.role === 'assistant'),
  );
  const saved = await h.call(`/api/v1/chats/${chatId}/library`, {
    json: {
      operationId: randomUUID(),
      entryId: String(reply!.id),
      text: 'Saved reply',
      name: 'reply.md',
    },
    auth: h.owner,
  });
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  const found = () => h.call('/api/v1/search?q=zebracrossing&limit=5', { auth: h.owner });
  assert.ok(
    (await found()).body.data.results.length >= 1,
    'the search finds the transcript before the clear',
  );
  assert.ok(h.count('SELECT COUNT(*) AS n FROM journal_entries WHERE chatId=?', chatId) >= 2);
  assert.ok(h.piCount('entries', chatId) > 0);
  const runIds = (
    h.db.prepare('SELECT id FROM runs WHERE chatId=?').all(chatId) as { id: string }[]
  ).map((row) => row.id);
  h.db
    .prepare(
      'INSERT INTO question_feedback(requestId,account,chatId,runId,sourceEntryId,created) VALUES (?,?,?,?,?,?)',
    )
    .run(
      'conversation-cleared-question',
      'owner',
      chatId,
      runIds[0]!,
      String(reply!.id),
      Date.now(),
    );
  assert.equal(h.count('SELECT COUNT(*) AS n FROM question_feedback WHERE chatId=?', chatId), 1);
  const piBefore = h.pi().prepare('SELECT id FROM conversations').all().length;
  const costs = h.count('SELECT COUNT(*) AS n FROM cost_events');
  const settings = () =>
    h
      .pi()
      .prepare(
        "SELECT kind FROM documents WHERE scope_kind='conversation' AND owner_id=? ORDER BY kind",
      )
      .all(chatId)
      .map((row) => row.kind);
  const piSettings = settings();
  assert.ok(piSettings.includes('pi.agent'), 'the conversation has its Pi settings');

  const operationId = randomUUID();
  const cleared = await h.clear(bot.id, operationId);
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
  assert.deepEqual(cleared.body.data, {
    botId: bot.id,
    chatId,
    runs: runIds.length,
    chats: 0,
    attachments: 1,
    replayed: false,
  });

  assert.deepEqual((await h.transcript(chatId)).entries, []);
  assert.equal(h.piCount('entries', chatId), 0);
  assert.equal(h.piCount('submissions', chatId), 0);
  assert.equal(h.piCount('tasks', chatId), 0);
  assert.equal(
    h.pi().prepare('SELECT id FROM conversations').all().length,
    piBefore,
    'the conversation keeps its Pi row and id',
  );
  assert.equal(
    h.count('SELECT COUNT(*) AS n FROM chats WHERE id=?', chatId),
    1,
    'feedback clears even though its source chat row stays',
  );
  assert.deepEqual(
    settings(),
    piSettings,
    'and its Pi settings, which hold the model and counters and never a message',
  );
  assert.deepEqual(
    h.db
      .prepare('SELECT kind FROM journal_entries WHERE chatId=?')
      .all(chatId)
      .map((row) => row.kind),
    ['chapter_opened'],
  );
  assert.equal(h.count('SELECT COUNT(*) AS n FROM episodes WHERE chatId=?', chatId), 1);
  for (const [table, column] of [
    ['journal_fts', 'chat_id'],
    ['attachments', 'chatId'],
    ['runs', 'chatId'],
    ['compactions', 'chatId'],
    ['conversation_recaps', 'chatId'],
    ['input_receipts', 'chatId'],
    ['question_feedback', 'chatId'],
  ] satisfies [string, string][]) {
    assert.equal(h.count(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column}=?`, chatId), 0, table);
  }
  for (const id of runIds)
    for (const [table, column] of [
      ['run_origins', 'runId'],
      ['run_requesters', 'rootRunId'],
      ['run_usage', 'runId'],
      ['run_labels', 'rootRunId'],
    ] satisfies [string, string][])
      assert.equal(
        h.count(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column}=?`, id),
        0,
        `${table} of a cleared run`,
      );
  assert.deepEqual(
    (await found()).body.data.results,
    [],
    'a search finds nothing from before the clear',
  );
  assert.equal(existsSync(filePath), false, 'the bytes of the uploaded file are gone');

  assert.equal(h.count('SELECT COUNT(*) AS n FROM bots WHERE id=?', bot.id), 1);
  assert.equal(
    h.runtime.knowledge
      .records()
      .filter((note) => note.botId === bot.id && note.status === 'active').length,
    2,
    'the knowledge note and the remembered fact',
  );
  assert.equal(h.count('SELECT COUNT(*) AS n FROM schedules WHERE id=?', schedule.id), 1);
  assert.equal(h.count('SELECT COUNT(*) AS n FROM schedule_occurrences WHERE id=?', 'occ-1'), 1);
  assert.equal(h.count('SELECT COUNT(*) AS n FROM work_items WHERE id=?', 'work-1'), 1);
  assert.equal(
    h.count('SELECT COUNT(*) AS n FROM cost_events'),
    costs,
    'what it cost stays on record',
  );
  assert.equal(
    h.count('SELECT COUNT(*) AS n FROM artifact_saves WHERE chatId=?', chatId),
    1,
    'a file saved to the Library stays',
  );
  assert.equal(
    h.count('SELECT COUNT(*) AS n FROM records_fts WHERE kind=? AND ref=?', 'work_item', 'work-1'),
    1,
    'the work item is still searchable',
  );
  const library = await h.call(`/api/v1/bots/${bot.id}/library`, { auth: h.owner });
  assert.equal(library.status, 200);
  assert.ok(
    JSON.stringify(library.body).includes('reply.md'),
    'the saved file is still in the Library',
  );

  const before = h.contexts.length;
  const second = await h.say('owner', chatId, 'Hello again');
  assert.equal(second.status, 'done');
  assert.deepEqual(await h.texts(chatId), ['Hello again', 'Done.']);
  const requests = h.contexts.slice(before).join('\n');
  assert.ok(
    requests.includes('Hello again') &&
      !requests.includes('zebracrossing') &&
      !requests.includes('Saved reply'),
    'the model is not given anything from before the clear',
  );
  assert.ok(h.count('SELECT COUNT(*) AS n FROM journal_entries WHERE chatId=?', chatId) >= 2);
  assert.equal(
    (await h.transcript(chatId)).entries.filter(
      (entry: { kind: string }) => entry.kind === 'botroom.input',
    ).length,
    1,
  );
  await until(() => !h.runtime.store.run(chatId));
});

test('a clear forgets the summary that Pi holds in memory, so the next request does not carry it', async (t) => {
  const h = await household(t, { compaction: { keepRecentTokens: 1 } });
  const bot = await h.make('Archivist');
  const chatId = await h.desk(bot.id);
  for (const text of ['The harbour invoice is INV-2041, due 2026-03-02.', 'Thanks', 'What next?']) {
    await h.say('owner', chatId, text);
    await until(() => !h.runtime.store.run(chatId));
  }
  const summary = await h.runtime.compactNow(chatId);
  assert.ok(summary?.summary?.includes('INV-2041'), JSON.stringify(summary));

  assert.equal((await h.clear(bot.id)).status, 200);
  assert.deepEqual((await h.transcript(chatId)).entries, []);
  assert.deepEqual(
    h
      .pi()
      .prepare('SELECT record FROM entries WHERE conversation_id=?')
      .all(chatId)
      .map((row) => Object.keys(JSON.parse(String(row.record))).sort()),
    [['conversationId', 'head', 'id', 'kind']],
    'the marker that starts the conversation afresh holds no content',
  );
  const cleared = h.contexts.length;
  await h.say('owner', chatId, 'Hello again');
  assert.ok(!h.contexts.slice(cleared).join().includes('INV-2041'));
  assert.deepEqual(await h.texts(chatId), ['Hello again', 'Done.']);
  assert.ok(
    !h
      .pi()
      .prepare('SELECT * FROM entries')
      .all()
      .some((row) => JSON.stringify(row).includes('INV-2041')),
  );
  await until(() => !h.runtime.store.run(chatId));
});

async function delegating(h: Household, bot: { id: string }, helper: { name: string }) {
  h.plan.current = (call) =>
    call.input.includes('Ask Helper') && call.step === 0
      ? { tool: ['message_bot', { bot: helper.name, message: 'Plan dinner. Request from bot.' }] }
      : undefined;
  const chatId = await h.desk(bot.id);
  assert.equal((await h.say('owner', chatId, 'Ask Helper to plan dinner')).status, 'done');
  await until(
    () =>
      !h.runtime.store
        .chats()
        .some((chat) => chat.rootId === chatId && h.runtime.store.run(chat.id)),
  );
  return chatId;
}

test('delegated and scheduled chats are emptied with the root conversation and keep their rows; a group, the other bot’s own conversation and another account’s conversation with the same shared bot are untouched', async (t) => {
  const h = await household(t);
  const bot = await h.make('Planner'),
    helper = await h.make('Helper');
  h.runtime.privacy.share({
    subject: 'bot',
    id: bot.id,
    person: h.naledikey,
    shared: true,
    actor: 'owner',
    actionId: randomUUID(),
  });
  const chatId = await delegating(h, bot, helper);
  const delegated = h.runtime.store
    .chats()
    .filter((chat) => chat.rootId === chatId && chat.id !== chatId);
  assert.equal(delegated.length, 1, 'the root delegated once');
  assert.equal(delegated[0]!.botId, helper.id);

  const delegatedRuns = h.count('SELECT COUNT(*) AS n FROM runs WHERE chatId=?', delegated[0]!.id);
  assert.ok(delegatedRuns >= 1 && h.piCount('entries', delegated[0]!.id) > 0);

  h.plan.current = () => undefined;
  const task = await h.runtime.createChat(bot.id, 'Scheduled responsibility', null, 'owner');
  h.db
    .prepare('UPDATE chats SET parentId=?, rootId=?, lineage=? WHERE id=?')
    .run(chatId, chatId, '[]', task.id);
  assert.equal(
    (
      await (
        await h.runtime.submit(task.id, 'A scheduled prompt', randomUUID(), null, {
          source: 'internal',
          account: 'owner',
        })
      ).wait(ctx)
    ).status,
    'done',
  );
  assert.ok(h.piCount('entries', task.id) > 0);
  const helperDesk = await h.desk(helper.id);
  await h.say('owner', helperDesk, 'Helper’s own conversation');
  const hers = await h.desk(bot.id, h.naledi);
  assert.notEqual(hers, chatId);
  await h.say(h.naledikey, hers, 'Naledi’s private words');
  const group = await h.call('/api/v1/groups', {
    json: {
      operationId: randomUUID(),
      name: 'Weekend',
      people: [h.naledikey],
      botIds: [bot.id],
      persistent: false,
      message: { content: 'Group words', addressed: [bot.id] },
    },
    auth: h.owner,
  });
  assert.equal(group.status, 201, JSON.stringify(group.body));
  await until(
    () =>
      h.db
        .prepare("SELECT chatId FROM threads WHERE kind='group'")
        .all()
        .some((row) => h.db.prepare('SELECT 1 FROM runs WHERE chatId=?').get(row.chatId!)),
    8000,
  );
  const backing = (
    h.db.prepare("SELECT chatId FROM threads WHERE kind='group'").all() as { chatId: string }[]
  ).map((row) => row.chatId);
  await until(() => !backing.some((id) => h.runtime.store.run(id)), 8000);
  const snapshot = () => ({
    helper: [
      h.count('SELECT COUNT(*) AS n FROM runs WHERE chatId=?', helperDesk),
      h.piCount('entries', helperDesk),
      h.count('SELECT COUNT(*) AS n FROM journal_entries WHERE chatId=?', helperDesk),
    ],
    hers: [
      h.count('SELECT COUNT(*) AS n FROM runs WHERE chatId=?', hers),
      h.piCount('entries', hers),
      h.count('SELECT COUNT(*) AS n FROM journal_entries WHERE chatId=?', hers),
    ],
    group: backing.map((id) => [
      h.count('SELECT COUNT(*) AS n FROM runs WHERE chatId=?', id),
      h.piCount('entries', id),
      h.count('SELECT COUNT(*) AS n FROM journal_entries WHERE chatId=?', id),
    ]),
  });
  const untouched = snapshot();
  assert.ok(
    untouched.helper[0]! >= 1 &&
      untouched.hers[0]! >= 1 &&
      untouched.group.every((row) => row[0]! >= 1),
    'each of them has a conversation to lose',
  );
  const piRows = h.pi().prepare('SELECT id FROM conversations').all().length;

  const threadRows = h.count('SELECT COUNT(*) AS n FROM threads WHERE chatId=?', delegated[0]!.id);
  const cleared = await h.clear(bot.id);
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
  assert.equal(cleared.body.data.chats, 2, 'the delegated chat and the scheduled run’s chat');
  for (const id of [delegated[0]!.id, task.id]) {
    assert.equal(
      h.count('SELECT COUNT(*) AS n FROM chats WHERE id=?', id),
      1,
      'the chat row stays',
    );
    assert.equal(
      h.db.prepare('SELECT title FROM chats WHERE id=?').get(id)!.title,
      '',
      'its label goes',
    );
    assert.equal(h.piCount('entries', id), 0);
    assert.equal(h.count('SELECT COUNT(*) AS n FROM runs WHERE chatId=?', id), 0);
  }
  assert.equal(
    h.count('SELECT COUNT(*) AS n FROM threads WHERE chatId=?', delegated[0]!.id),
    threadRows,
    'its thread row, if it had one, stays',
  );
  assert.equal(h.piCount('tasks', delegated[0]!.id) + h.piCount('submissions', task.id), 0);
  assert.equal(
    h.pi().prepare('SELECT id FROM conversations').all().length,
    piRows,
    'every Pi conversation row stays',
  );
  assert.deepEqual(snapshot(), untouched, 'nothing else changed');
  assert.deepEqual(await h.texts(hers), ['Naledi’s private words', 'Done.']);
  assert.equal(
    h.runtime.knowledge.records().filter((note) => note.botId === helper.id).length,
    0,
    'the other bot’s memory is not this clear’s business',
  );
});

test('another account and an API token are refused, and nothing changes', async (t) => {
  const h = await household(t);
  const bot = await h.make('Butler'),
    secret = await h.make('Private');
  h.runtime.privacy.share({
    subject: 'bot',
    id: bot.id,
    person: h.naledikey,
    shared: true,
    actor: 'owner',
    actionId: randomUUID(),
  });
  const chatId = await h.desk(bot.id),
    other = await h.desk(secret.id);
  await h.say('owner', chatId, 'Words that stay');
  await h.say('owner', other, 'Words that also stay');
  const state = () => [
    h.count('SELECT COUNT(*) AS n FROM runs'),
    h.count('SELECT COUNT(*) AS n FROM journal_entries'),
    h.piCount('entries', chatId),
    h.count(
      'SELECT COUNT(*) AS n FROM application_operation_receipts WHERE operation=?',
      'conversation.clear',
    ),
    h.count('SELECT COUNT(*) AS n FROM chat_stop_epochs'),
  ];
  const before = state();
  const journalBefore = h.db
    .prepare('SELECT id,kind,chatId FROM journal_entries')
    .all()
    .map((row) => JSON.stringify(row));
  const operationId = randomUUID();

  const shared = await h.clear(bot.id, operationId, h.naledi);
  assert.equal(shared.status, 403, 'a person the bot is shared with sees it and does not own it');
  assert.match(shared.body.error.message, /Only this bot’s owner can clear its conversation/);
  const unseen = await h.clear(secret.id, operationId, h.naledi);
  assert.equal(unseen.status, 404, 'a private bot looks like no bot');
  assert.equal((await h.clear('nope', operationId, h.naledi)).status, 404);
  assert.equal((await h.clear('nope')).status, 404);
  for (const scopes of [['read'], ['read', 'chat'], ['chat']]) {
    const refused = await h.clear(bot.id, randomUUID(), await h.token({ scopes }));
    assert.equal(refused.status, 403, `a ${scopes} token cannot clear`);
  }
  assert.equal((await h.clear(bot.id, randomUUID(), {})).status, 401, 'no sign-in');
  assert.equal(
    (
      await h.call(`/api/v1/bots/${bot.id}/conversation/clear`, {
        json: { operationId: 'x' },
        auth: h.owner,
      })
    ).status,
    400,
    'a malformed operationId',
  );
  assert.equal(
    (
      await h.call(`/api/v1/bots/${bot.id}/conversation/clear`, {
        json: { operationId, extra: 1 },
        auth: h.owner,
      })
    ).status,
    400,
    'a field the contract does not name',
  );
  assert.deepEqual(state(), before, 'no refusal changed anything');
  assert.deepEqual(await h.texts(chatId), ['Words that stay', 'Done.']);
  assert.deepEqual(await h.texts(other), ['Words that also stay', 'Done.']);

  assert.equal((await h.clear(bot.id, operationId)).status, 200);
  assert.deepEqual(await h.texts(chatId), []);
  assert.deepEqual(await h.texts(other), ['Words that also stay', 'Done.']);
  const reused = await h.clear(secret.id, operationId);
  assert.equal(reused.status, 409, JSON.stringify(reused.body));
  assert.deepEqual(await h.texts(other), ['Words that also stay', 'Done.']);
});

test('a retry with the same operation ID answers the first result and never removes a message sent after the clear', async (t) => {
  const h = await household(t);
  const bot = await h.make('Butler');
  const chatId = await h.desk(bot.id);
  await h.say('owner', chatId, 'Before the clear');
  const operationId = randomUUID();
  const first = await h.clear(bot.id, operationId);
  assert.equal(first.status, 200);
  assert.equal(first.body.data.replayed, false);

  await h.say('owner', chatId, 'After the clear');
  const runs = h.count('SELECT COUNT(*) AS n FROM runs WHERE chatId=?', chatId);
  const retried = await h.clear(bot.id, operationId);
  assert.equal(retried.status, 200, JSON.stringify(retried.body));
  assert.deepEqual(
    { ...retried.body.data, replayed: false },
    first.body.data,
    'the same answer, marked as a repeat',
  );
  assert.equal(retried.body.data.replayed, true);
  assert.deepEqual(
    await h.texts(chatId),
    ['After the clear', 'Done.'],
    'the new message is still there',
  );
  assert.equal(h.count('SELECT COUNT(*) AS n FROM runs WHERE chatId=?', chatId), runs);
  assert.equal(
    h.count(
      'SELECT COUNT(*) AS n FROM application_operation_receipts WHERE operation=?',
      'conversation.clear',
    ),
    1,
    'one record, however many times it is asked',
  );

  assert.equal((await h.clear(bot.id)).status, 200);
  assert.deepEqual(await h.texts(chatId), []);
});

test('a clear while a run is active stops it, finishes its last write first, and a stopped run cannot write afterwards', async (t) => {
  const h = await household(t);
  const bot = await h.make('Butler');
  const chatId = await h.desk(bot.id);
  await h.say('owner', chatId, 'Settled words');
  h.plan.current = (call) => (call.input.includes('HOLD') ? { hang: true } : undefined);
  const running = await h.runtime.submit(chatId, 'HOLD this one', randomUUID(), null, {
    source: 'owner',
    words: 'person',
    account: 'owner',
  });
  await until(() => h.runtime.store.run(chatId)?.status === 'running');
  const runId = h.runtime.store.run(chatId)!.id;
  const epoch = () =>
    (h.db.prepare('SELECT epoch FROM chat_stop_epochs WHERE chatId=?').get(chatId)?.epoch as
      | number
      | undefined) ?? 0;
  const epochBefore = epoch();
  const ended = running.wait(ctx);

  const clearing = h.runtime.clearConversation({
    botId: bot.id,
    operationId: randomUUID(),
    account: 'owner',
  });
  await assert.rejects(
    h.runtime.submit(chatId, 'Sent during the clear', randomUUID(), null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    }),
    /being cleared/,
  );
  await assert.rejects(
    h.runtime.clearConversation({ botId: bot.id, operationId: randomUUID(), account: 'owner' }),
    { code: 'still_stopping' },
  );
  const result = await clearing;
  assert.equal(result.chatId, chatId);
  assert.ok(epoch() > epochBefore, 'Stop counts only grow');
  assert.equal((await ended).status, 'unanswered', 'the held run was stopped, not answered');

  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(h.count('SELECT COUNT(*) AS n FROM runs WHERE id=?', runId), 0);
  assert.equal(h.count('SELECT COUNT(*) AS n FROM runs WHERE chatId=?', chatId), 0);
  assert.equal(
    h.count('SELECT COUNT(*) AS n FROM activity WHERE chatId=?', chatId),
    0,
    'a stopped run leaves no line behind',
  );
  for (const table of [
    'doctor_cases',
    'conversation_recaps',
    'compactions',
    'attention_events',
    'chat_briefs',
    'episodes',
  ]) {
    assert.equal(
      h.count(
        `SELECT COUNT(*) AS n FROM ${table} WHERE chatId=?${table === 'episodes' ? " AND title<>'New chapter'" : ''}`,
        chatId,
      ),
      0,
      `${table} holds nothing of the stopped run`,
    );
  }
  assert.equal(h.count('SELECT COUNT(*) AS n FROM run_failures WHERE runId=?', runId), 0);
  assert.deepEqual(
    h.db
      .prepare('SELECT kind FROM journal_entries WHERE chatId=?')
      .all(chatId)
      .map((row) => row.kind),
    ['chapter_opened'],
  );
  assert.equal(h.piCount('entries', chatId), 0);
  assert.deepEqual(await h.texts(chatId), []);
  assert.ok(epoch() >= epochBefore + 1);

  assert.equal((await h.say('owner', chatId, 'A fresh start')).status, 'done');
  assert.deepEqual(await h.texts(chatId), ['A fresh start', 'Done.']);
});

function plant(db: DatabaseSync, table: string, ids: Ids, tag: string) {
  const columns = db.prepare(`PRAGMA table_info("${table}")`).all() as Column[];
  const scope: Record<string, string> = {
    chatId: ids.chatId,
    chat_id: ids.chatId,
    runId: ids.runId,
    rootRunId: ids.runId,
  };
  if (table === 'work_owner_corrections') {
    if (!plant(db, 'work_items', ids, tag)) return false;
    const item = db.prepare('SELECT id FROM work_items WHERE chatId=?').get(ids.chatId);
    if (!item) return false;
    scope.workItemId = String(item.id);
  }
  if (table === 'conversation_question_answers') {
    const question = db
      .prepare('SELECT id FROM conversation_requests WHERE chatId=?')
      .get(ids.chatId);
    if (!question) return false;
    scope.requestId = String(question.id);
  }
  if (table === 'calls') {
    scope.trigger = 'schedule';
    scope.status = 'ended';
  }
  if (table === 'meetings') {
    scope.status = 'ready';
  }
  if (table === 'push_active') {
    scope.kind = 'result';
    scope.account = 'owner';
  }
  for (const filler of [
    (name: string) => JSON.stringify(`${table}.${name}.${tag}`),
    (name: string) => `${table}.${name}.${tag}`,
    () => '{}',
    () => '[]',
    () => '0',
  ]) {
    const values = columns
      .filter((column) => column.name in scope || column.notnull || column.pk)
      .map((column): [string, SQLInputValue] => {
        if (column.name in scope) return [column.name, scope[column.name]!];
        if (/INT|REAL|NUM|BOOL/i.test(column.type))
          return [column.name, Math.floor(Math.random() * 1e9)];
        if (/BLOB/i.test(column.type)) return [column.name, Buffer.from(tag)];
        return [column.name, filler(column.name)];
      });
    if (!values.length) return false;
    try {
      db.prepare(
        `INSERT INTO "${table}"(${values.map(([name]) => `"${name}"`).join(',')}) VALUES (${values.map(() => '?').join(',')})`,
      ).run(...values.map(([, value]) => value));
      return true;
    } catch {}
  }
  return false;
}

const KEPT_AFTER_CLEAR = [
  'about_you',
  'artifact_saves',
  'chat_models',
  'chat_owners',
  'chat_stop_epochs',
  'chat_thinking',
  'cloud_bindings',
  'computer_action_log',
  'computer_audit',
  'conversation_goal_extras',
  'conversation_goal_updates',
  'conversation_goals',
  'conversation_life',
  'conversation_life_actions',
  'cost_events',
  'created_items',
  'dream_all_items',
  'egress_audit',
  'group_escalations',
  'group_message_reaction_operations',
  'group_message_reactions',
  'group_run_inputs',
  'group_window_notes',
  'heartbeat_runs',
  'library_links',
  'live_activities',
  'page_versions',
  'pages',
  'people',
  'provider_sessions',
  'schedule_trash',
  'schedules',
  'standing_actions',
  'vault_audit',
  'wake_runs',
  'watch_sources',
  'webhook_deliveries',
  'webhook_triggers',
  'work_item_execution_runs',
  'work_items',
];

test('every classified table is honoured: a cleared table loses the conversation’s rows and keeps another conversation’s, a kept table keeps both', async (t) => {
  const h = await household(t);
  const bot = await h.make('Butler'),
    other = await h.make('Other');
  const chatId = await h.desk(bot.id),
    elsewhere = await h.desk(other.id);
  await h.say('owner', chatId, 'Mine');
  await h.say('owner', elsewhere, 'Theirs');
  const mine = { chatId, runId: h.runtime.store.latestRun(chatId)!.id },
    theirs = { chatId: elsewhere, runId: h.runtime.store.latestRun(elsewhere)!.id };
  const planted: string[] = [];
  const scoped = (table: string) =>
    (h.db.prepare(`PRAGMA table_info("${table}")`).all() as Column[]).some((column) =>
      ['chatId', 'chat_id', 'runId', 'rootRunId'].includes(column.name),
    );
  const rowsOf = (table: string, ids: Ids) => {
    const columns = (h.db.prepare(`PRAGMA table_info("${table}")`).all() as Column[]).map(
      (column) => column.name,
    );
    const clauses = (
      [
        ['chatId', ids.chatId],
        ['chat_id', ids.chatId],
        ['runId', ids.runId],
        ['rootRunId', ids.runId],
      ] satisfies [string, string][]
    ).filter(([name]) => columns.includes(name));
    return clauses.length
      ? (h.db
          .prepare(
            `SELECT COUNT(*) AS n FROM "${table}" WHERE ${clauses.map(([name]) => `"${name}"=?`).join(' OR ')}`,
          )
          .get(...clauses.map(([, value]) => value))!.n as number)
      : 0;
  };
  for (const ids of [mine, theirs])
    h.db
      .prepare('INSERT INTO chat_operation_references VALUES (?,?,?,?,?,?,?,?)')
      .run('owner', randomUUID(), ids.chatId, 'a'.repeat(64), randomUUID(), 'run', ids.runId, 1);
  const refused: string[] = [];
  for (const table of [...Object.keys(CLEARED), ...Object.keys(KEPT), ...Object.keys(PARTIAL)]) {
    if (!h.db.prepare('SELECT 1 FROM sqlite_master WHERE name=?').get(table) || !scoped(table))
      continue;
    const a = rowsOf(table, mine) > 0 || plant(h.db, table, mine, 'mine'),
      b = rowsOf(table, theirs) > 0 || plant(h.db, table, theirs, 'theirs');
    if (a && b) planted.push(table);
    else refused.push(table);
  }
  assert.deepEqual(refused, [], 'every table that holds a chat or a run was checked');
  assert.ok(planted.length >= 100, `every scoped table was checked (${planted.length})`);
  const cleared = await h.clear(bot.id);
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
  const wrong: string[] = [];
  const kept: string[] = [];
  for (const table of planted) {
    const own = ['journal_entries', 'episodes', 'journal_fts'].includes(table)
      ? (h.db
          .prepare(
            `SELECT COUNT(*) AS n FROM "${table}" WHERE ${table === 'journal_fts' ? 'chat_id' : 'chatId'}=? AND ${table === 'journal_entries' ? "kind<>'chapter_opened'" : table === 'episodes' ? "title<>'New chapter'" : '1=1'}`,
          )
          .get(mine.chatId)!.n as number)
      : rowsOf(table, mine);
    if (own > 0) kept.push(table);
    if (rowsOf(table, theirs) < 1) wrong.push(`${table}: another conversation’s row was removed`);
  }
  assert.deepEqual(wrong, []);
  assert.deepEqual(
    kept.sort(),
    KEPT_AFTER_CLEAR,
    'a clear keeps only these tables’ rows, whatever the classification says',
  );
});

test('what the person chose for the conversation stays, and Dreaming no longer points into the cleared entries', async (t) => {
  const h = await household(t);
  const bot = await h.make('Butler'),
    other = await h.make('Other');
  h.runtime.privacy.share({
    subject: 'bot',
    id: bot.id,
    person: h.naledikey,
    shared: true,
    actor: 'owner',
    actionId: randomUUID(),
  });
  const chatId = await h.desk(bot.id),
    elsewhere = await h.desk(other.id);
  await h.say('owner', chatId, 'Plan the trip to the coast');
  h.runtime.conversationLife.change({
    chatId,
    expectedRevision: h.runtime.conversationLife.metadata(chatId).revision,
    action: 'exclude',
    actionId: randomUUID(),
  });
  const epoch =
    (h.db.prepare('SELECT epoch FROM chat_stop_epochs WHERE chatId=?').get(chatId)?.epoch as
      | number
      | undefined) ?? 0;
  const runId = h.runtime.store.latestRun(chatId)!.id;
  h.db.prepare('INSERT INTO dream_cursors VALUES (?,?)').run(chatId, '{"after":"entry-7"}');
  h.db.prepare('INSERT INTO dream_cursors VALUES (?,?)').run(elsewhere, '{"after":"entry-9"}');
  h.db.prepare('INSERT INTO dream_progress VALUES (?,?)').run(bot.id, chatId);
  h.db.prepare('INSERT INTO dream_progress VALUES (?,?)').run(other.id, elsewhere);
  h.db
    .prepare(
      "INSERT INTO dream_jobs VALUES ('dream-1',?,?,'dr-1','completed',1,2,'{}','{\"covered\":[\"words\"]}','{}','{}')",
    )
    .run(bot.id, chatId);
  h.db.prepare("INSERT INTO dream_requests VALUES (?,'dr-1',?,'dream-1')").run(bot.id, chatId);
  h.db.prepare("INSERT INTO dream_effects VALUES ('effect-1','dream-1','applied','{}')").run();
  h.db
    .prepare(
      "INSERT INTO wake_runs(id,workItemId,botId,account,dueAt,deskChatId,taskChatId,runId,status,content,error,created,trigger,reply) VALUES ('wake-1','work-1',?,'owner',5,?,'task-1',?,'delivered','The wake result text',NULL,1,'due','A reply')",
    )
    .run(bot.id, chatId, runId);
  h.db
    .prepare(
      "INSERT INTO skill_proposals(id,chatId,botId,requestId,account,payload,status,skillId,created,decided) VALUES ('prop-1',?,?,'r1','owner',?,'pending',NULL,1,NULL)",
    )
    .run(
      chatId,
      bot.id,
      JSON.stringify({
        name: 'Zebra skill',
        description: 'Words from the cleared conversation',
        body: 'Body',
      }),
    );
  assert.equal(
    h.count("SELECT COUNT(*) AS n FROM records_fts WHERE kind='proposal' AND ref='prop-1'"),
    1,
    'the proposal is searchable before the clear',
  );
  const event = h.db
    .prepare(
      "INSERT INTO attention_events(chatId,messageKey,kind,timestamp) VALUES (?,'[\"1\",0]','result',1)",
    )
    .run(chatId).lastInsertRowid;
  h.db.prepare('INSERT INTO attention_reads VALUES (?,?)').run('owner', event);
  const reply = (chat: string, key: string) =>
    Number(
      h.db
        .prepare(
          "INSERT INTO attention_events(chatId,messageKey,kind,timestamp) VALUES (?,?,'result',2)",
        )
        .run(chat, key).lastInsertRowid,
    );
  const unread = reply(chatId, '["2",0]'),
    keptUnread = reply(elsewhere, '["3",0]');
  const unreadIds = () => h.runtime.attention.unread('owner').map((row) => row.id);
  const before = unreadIds();
  assert.ok(
    before.includes(unread) && before.includes(keptUnread),
    'both replies are unread before the clear',
  );
  await h.runtime.snapshot(chatId, 'owner');

  assert.equal((await h.clear(bot.id)).status, 200);

  assert.equal(
    h.runtime.conversationLife.metadata(chatId).excluded,
    true,
    'the Dreaming exclusion stays',
  );
  assert.equal(h.count('SELECT COUNT(*) AS n FROM chat_owners WHERE chatId=?', chatId), 1);
  assert.equal(
    h.runtime.store.deskFor(bot.id, 'account:owner')?.id,
    chatId,
    'the same chat is still the bot’s one conversation',
  );
  assert.equal(
    h.count("SELECT COUNT(*) AS n FROM threads WHERE chatId=? AND kind='desk'", chatId),
    1,
  );
  assert.ok(
    ((h.db.prepare('SELECT epoch FROM chat_stop_epochs WHERE chatId=?').get(chatId)?.epoch as
      | number
      | undefined) ?? 0) >= epoch,
    'stop counts never go back',
  );
  assert.equal(h.count('SELECT COUNT(*) AS n FROM dream_cursors WHERE chatId=?', chatId), 0);
  assert.equal(h.count('SELECT COUNT(*) AS n FROM dream_cursors WHERE chatId=?', elsewhere), 1);
  assert.equal(h.count('SELECT COUNT(*) AS n FROM dream_progress WHERE lastChat=?', chatId), 0);
  assert.equal(h.count('SELECT COUNT(*) AS n FROM dream_progress WHERE lastChat=?', elsewhere), 1);
  assert.equal(h.count("SELECT COUNT(*) AS n FROM dream_jobs WHERE id='dream-1'"), 0);
  assert.equal(
    h.count("SELECT COUNT(*) AS n FROM dream_requests WHERE jobId='dream-1'") +
      h.count("SELECT COUNT(*) AS n FROM dream_effects WHERE jobId='dream-1'"),
    0,
  );
  assert.deepEqual(
    {
      ...h.db
        .prepare("SELECT status, content, reply, dueAt FROM wake_runs WHERE id='wake-1'")
        .get(),
    },
    { status: 'delivered', content: null, reply: null, dueAt: 5 },
  );
  assert.equal(h.runtime.wake.notifications(chatId).length, 0);
  assert.equal(h.count('SELECT COUNT(*) AS n FROM attention_events WHERE chatId=?', chatId), 0);
  assert.equal(h.count('SELECT COUNT(*) AS n FROM attention_reads WHERE eventId=?', event), 0);
  assert.deepEqual(unreadIds(), [keptUnread], 'the cleared reply is no longer unread');
  assert.equal(
    (await h.runtime.attention.snapshot('owner', chatId)).chats.find(
      (chat) => chat.chatId === chatId,
    )?.unread ?? 0,
    0,
    'the cleared conversation has no unread badge',
  );
  assert.equal(h.count("SELECT COUNT(*) AS n FROM skill_proposals WHERE id='prop-1'"), 0);
  assert.equal(
    h.count("SELECT COUNT(*) AS n FROM records_fts WHERE kind='proposal' AND ref='prop-1'"),
    0,
    'a cleared proposal is no longer searchable',
  );

  await h.say('owner', chatId, 'Now plan dinner');
  h.db.prepare('INSERT INTO chat_models VALUES (?,?,?)').run(chatId, 'openai', 'gpt-6-luna');
  assert.equal((await h.clear(bot.id)).status, 200);
  assert.deepEqual(
    { ...h.db.prepare('SELECT provider, model FROM chat_models WHERE chatId=?').get(chatId) },
    { provider: 'openai', model: 'gpt-6-luna' },
    'the model chosen for the conversation stays',
  );
});

test('kept rows that name a cleared run or entry still read: memory provenance, a citation, a Library link, a work item’s history and execution fence, and a schedule', async (t) => {
  const h = await household(t);
  const bot = await h.make('Butler');
  const chatId = await h.desk(bot.id);
  await h.say('owner', chatId, 'The council wants the receipt by Friday');
  const run = h.runtime.store.latestRun(chatId)!;
  const entryId = `message-${run.id}`;
  assert.ok(
    h.runtime.store.journalEntry(entryId),
    'the message is a journal entry before the clear',
  );
  const note = h.runtime.knowledge.save(
    bot.id,
    { note: { title: 'Levy receipt', body: 'Due Friday.', type: 'fact', tags: [], links: [] } },
    [{ chatId, entryId, timestamp: null }],
  );
  h.runtime.libraryLinks.addLink({
    account: 'owner',
    botId: bot.id,
    chatId,
    entryId,
    url: 'https://docs.google.com/spreadsheets/d/abc123',
    name: 'Levy sheet',
  });
  h.db
    .prepare(
      "INSERT INTO work_items(id,botId,account,chatId,title,kind,status,doneWhen,nextAction,nextActionAt,waitingOn,authority,priority,evidence,dedupeKey,revision,source,created,updated,closed,lastRunId,lastOutcome) VALUES ('work-1',?,'owner',?,'Chase the council','task','open','Receipt filed',NULL,NULL,NULL,'[]',0,'asked in the conversation',NULL,1,?,1,1,NULL,?,'continue')",
    )
    .run(bot.id, chatId, JSON.stringify({ chatId, entryId }), run.id);
  const execution = h.runtime.workItems.executions.capture('work-1');
  h.runtime.workItems.executions.bind(run.id, execution);
  h.runtime.workItems.executions.rememberOrigin('work-1', run.id);
  const paused = await h.runtime.workControls.pause('owner', 'work-1', {
    operationId: randomUUID(),
    expectedRevision: 1,
  });
  assert.equal(paused.item.status, 'paused');
  h.db
    .prepare(
      "INSERT INTO run_outcomes(runId,chatId,botId,account,outcome,reason,nextAction,waitingOn,wakeAt,evidence,workItemId,created) VALUES (?,?,?,'owner','continue','Asked them','Wait for the reply',NULL,NULL,'A call at noon','work-1',1)",
    )
    .run(run.id, chatId, bot.id);
  h.db
    .prepare(
      "INSERT INTO run_outcomes(runId,chatId,botId,account,outcome,reason,nextAction,waitingOn,wakeAt,evidence,workItemId,created) VALUES (?,?,?,'owner','done','Said hello',NULL,NULL,NULL,NULL,NULL,1)",
    )
    .run(`${run.id}-other`, chatId, bot.id);
  const schedule = h.runtime.automation.create(
    { chatId, prompt: 'Stretch', spec: { type: 'interval', minutes: 5 } },
    { reviewed: true, account: 'owner' },
  );
  h.db
    .prepare(
      "INSERT INTO schedule_occurrences(id,scheduleId,due,status,error) VALUES ('occ-1',?,1,'delivered',NULL)",
    )
    .run(schedule.id);
  h.db
    .prepare(
      "INSERT INTO schedule_runs(requestId,scheduleId,deliveryChatId,taskChatId,account,scope,scheduleState,prompt,model,status,runId,entryId,created,delivered,botId,chatId) VALUES ('schedule-1',?,?,'task-x','owner','s','{}','Stretch','{}','delivered',?,'entry-1',1,1,?,?)",
    )
    .run(schedule.id, chatId, run.id, bot.id, chatId);

  assert.equal(
    (await h.call(`/api/v1/bots/${bot.id}/schedules`, { auth: h.owner })).status,
    200,
    'the schedule list reads before the clear',
  );
  assert.equal((await h.clear(bot.id)).status, 200);

  assert.deepEqual({ ...h.runtime.workItems.executions.forRun(run.id) }, execution);
  assert.throws(() => h.runtime.workItems.executions.assert(execution), /paused, ended or changed/);
  await assert.rejects(
    h.runtime.workControls.resume('owner', 'work-1', {
      operationId: randomUUID(),
      expectedRevision: paused.item.revision,
    }),
    /original request stopped|no longer authorizes/,
  );
  assert.equal(h.count('SELECT COUNT(*) AS n FROM runs WHERE chatId=?', chatId), 0);

  const notes = await h.call(`/api/v1/chats/${chatId}/knowledge?q=Levy`, { auth: h.owner });
  assert.equal(notes.status, 200, JSON.stringify(notes.body));
  assert.equal(
    notes.body.data.notes.find((entry: { title: string }) => entry.title === 'Levy receipt')
      ?.sources[0]?.chatId,
    chatId,
  );
  await assert.rejects(
    h.runtime.recallSource(h.runtime.store.chat(chatId), note.id, { chatId, entryId }),
    /No entry of this conversation holds that citation/,
  );
  assert.equal(h.runtime.citations.original(chatId, entryId), null);
  const snapshot = await h.runtime.snapshot(chatId, 'owner');
  assert.ok(snapshot, 'the workspace snapshot reads');
  const library = await h.call(`/api/v1/bots/${bot.id}/library`, { auth: h.owner });
  assert.equal(library.status, 200, JSON.stringify(library.body));
  assert.ok(
    JSON.stringify(library.body).includes('Levy sheet'),
    'the linked file is still in the Library',
  );
  assert.equal(
    h.db.prepare("SELECT title FROM work_items WHERE id='work-1'").get()?.title,
    'Chase the council',
  );
  assert.deepEqual(
    h.db
      .prepare("SELECT outcome FROM run_outcomes WHERE workItemId='work-1'")
      .all()
      .map((row) => row.outcome),
    ['continue'],
    'the item keeps the history recorded against it',
  );
  assert.equal(
    h.count('SELECT COUNT(*) AS n FROM run_outcomes WHERE workItemId IS NULL AND chatId=?', chatId),
    0,
    'an outcome with no work item went with its run',
  );
  assert.equal(
    h.count('SELECT COUNT(*) AS n FROM schedule_occurrences WHERE scheduleId=?', schedule.id),
    1,
  );
  assert.equal(
    h.count('SELECT COUNT(*) AS n FROM schedule_runs WHERE scheduleId=?', schedule.id),
    0,
    'the delivered run, which held its result, went',
  );
  const listed = await h.call(`/api/v1/bots/${bot.id}/schedules`, { auth: h.owner });
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  assert.ok(JSON.stringify(listed.body).includes('Stretch'));
});

test('a message that was being accepted when the clear began is cancelled and leaves nothing, and the same operation asked twice at once clears once', async (t) => {
  const entered = (Promise as WithResolvers).withResolvers(),
    gate = (Promise as WithResolvers).withResolvers(),
    late = randomUUID();
  const h = await household(t, {
    beforeAdmission: async ({ requestId }) => {
      if (requestId === late) {
        entered.resolve();
        await gate.promise;
      }
    },
  });
  const bot = await h.make('Butler');
  const chatId = await h.desk(bot.id);
  await h.say('owner', chatId, 'Settled words');
  const accepting = h.runtime.submit(chatId, 'Sent as the clear begins', late, null, {
    source: 'owner',
    words: 'person',
    account: 'owner',
  });
  const refused = assert.rejects(accepting, /stopped|cancel/i);
  await entered.promise;
  const operationId = randomUUID();
  const clearing = h.runtime.clearConversation({ botId: bot.id, operationId, account: 'owner' });
  let done = false;
  void clearing.then(
    () => {
      done = true;
    },
    () => {
      done = true;
    },
  );
  await assert.rejects(
    h.runtime.clearConversation({ botId: bot.id, operationId, account: 'owner' }),
    { code: 'still_stopping' },
  );
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(done, false, 'the clear waits for the message that was being accepted');
  gate.resolve();
  await refused;
  const result = await clearing;
  assert.equal(result.replayed, false);
  assert.equal(h.count('SELECT COUNT(*) AS n FROM runs WHERE chatId=?', chatId), 0);
  assert.equal(h.piCount('entries', chatId), 0);
  assert.equal(h.piCount('submissions', chatId), 0);
  assert.deepEqual(
    h.db
      .prepare('SELECT kind FROM journal_entries WHERE chatId=?')
      .all(chatId)
      .map((row) => row.kind),
    ['chapter_opened'],
  );
  assert.deepEqual(await h.texts(chatId), []);
  assert.equal(
    (await h.runtime.clearConversation({ botId: bot.id, operationId, account: 'owner' })).replayed,
    true,
  );
});

test('a clear waits for a job still being cancelled on a paired computer, because that job row is what keeps sending the cancel', async (t) => {
  const h = await household(t, { clearSettleMs: 40 });
  const bot = await h.make('Butler');
  const chatId = await h.desk(bot.id);
  await h.say('owner', chatId, 'Please chase the zebracrossing receipt.');
  const now = Date.now();
  h.db
    .prepare(
      "INSERT INTO execution_jobs(id, requestKey, botId, chatId, input, requirements, status, reason, workerId, deadline, created, updated) VALUES ('job-stopping', 'job-stopping', ?, ?, '{}', '{}', 'cancelling', '', 'worker-away', ?, ?, ?)",
    )
    .run(bot.id, chatId, now + 60_000, now, now);
  const operationId = randomUUID();
  const refused = await h.clear(bot.id, operationId);
  assert.equal(refused.status, 503, JSON.stringify(refused.body));
  assert.match(JSON.stringify(refused.body), /still stopping/);
  assert.equal(
    h.count(
      "SELECT COUNT(*) AS n FROM execution_jobs WHERE id='job-stopping' AND status='cancelling'",
    ),
    1,
    'the job keeps its row until the computer acknowledges the cancel',
  );
  assert.ok(
    h.count('SELECT COUNT(*) AS n FROM runs WHERE chatId=?', chatId) > 0,
    'nothing was cleared',
  );
  h.db.prepare("UPDATE execution_jobs SET status='cancelled' WHERE id='job-stopping'").run();
  assert.equal(
    (await h.clear(bot.id, operationId)).status,
    200,
    'the same operation succeeds once the computer has stopped',
  );
  assert.equal(h.count("SELECT COUNT(*) AS n FROM execution_jobs WHERE id='job-stopping'"), 0);
});

test('a delegated chat that was emptied is used again by the next delegation and holds only the new request', async (t) => {
  const h = await household(t);
  const bot = await h.make('Planner'),
    helper = await h.make('Helper');
  const chatId = await delegating(h, bot, helper);
  const delegated = h.runtime.store
    .chats()
    .find((chat) => chat.rootId === chatId && chat.id !== chatId)!;
  assert.ok((await h.texts(delegated.id)).some((text) => text.includes('Plan dinner')));
  assert.equal((await h.clear(bot.id)).status, 200);
  const owned = (extra: string) =>
    h
      .pi()
      .prepare(`SELECT COUNT(*) AS n FROM conversations WHERE owner_task_id IS NOT NULL${extra}`)
      .get()!.n;
  assert.ok(Number(owned('')) > 0);
  assert.equal(owned(' AND owner_task_id NOT IN (SELECT id FROM tasks)'), 0);
  assert.equal(
    h.pi().prepare("SELECT COUNT(*) AS n FROM tasks WHERE record LIKE '%dinner%'").get()!.n,
    0,
    'the tasks that stay hold none of the cleared request',
  );
  const before = h.contexts.length;
  h.plan.current = (call) =>
    call.input.includes('Ask Helper') && call.step === 0
      ? { tool: ['message_bot', { bot: helper.name, message: 'Plan lunch. Request from bot.' }] }
      : undefined;
  assert.equal((await h.say('owner', chatId, 'Ask Helper to plan lunch')).status, 'done');
  await until(
    () =>
      !h.runtime.store
        .chats()
        .some((chat) => chat.rootId === chatId && h.runtime.store.run(chat.id)),
  );
  const children = h.runtime.store
    .chats()
    .filter((chat) => chat.rootId === chatId && chat.id !== chatId);
  const written = (await Promise.all(children.map((chat) => h.texts(chat.id)))).flat().join('\n');
  assert.ok(written.includes('Plan lunch'), 'the delegation reached a chat under the conversation');
  assert.ok(!written.includes('Plan dinner'), 'and none of the cleared request is in it');
  assert.ok(
    !h.contexts.slice(before).join('\n').includes('Plan dinner'),
    'or in what the model was sent',
  );
});

test('the chats a helper or a public researcher works in go with the conversation that asked, and no other root chat does', async (t) => {
  const h = await household(t);
  const MARK = 'ZQXCANARY';
  const bot = await h.make('Butler');
  const chatId = await h.desk(bot.id);
  h.plan.current = (call) => {
    if (/You are a helper doing a job/.test(call.input))
      return call.step === 0
        ? {
            tool: [
              'helper_report',
              {
                status: 'completed',
                summary: `${MARK} the statement shows a debt`,
                findings: [{ text: `${MARK} finding`, citation: 'entry:statement' }],
              },
            ],
          }
        : { text: `${MARK} helper finished` };
    if (call.input.includes('USE-HELPER'))
      return call.step === 0
        ? {
            tool: [
              'helper_run',
              {
                task: `${MARK} read my bank statement`,
                model: { provider: 'openai', id: 'gpt-6-luna' },
              },
            ],
          }
        : { text: 'Summarised.' };
    return undefined;
  };
  assert.equal(
    (await h.say('owner', chatId, 'USE-HELPER please read my statement')).status,
    'done',
  );
  const helperChat = h.db
    .prepare("SELECT c.id FROM chats c JOIN threads t ON t.chatId=c.id WHERE t.kind='helper'")
    .get()!.id as string;
  assert.equal(h.count('SELECT COUNT(*) AS n FROM helper_reports WHERE chatId=?', helperChat), 1);
  assert.ok(h.piCount('entries', helperChat) > 0);
  const research = await h.runtime.createChat(bot.id, `Helper: ${MARK} brief`, null, 'owner');
  h.runtime.store.setThread(research.id, bot.id, 'helper', 'account:owner');
  const parent = h.runtime.store.latestRun(chatId)!;
  h.db
    .prepare('INSERT INTO public_research_contexts VALUES (?,?,?,?,?,?,?,?,?)')
    .run(
      research.id,
      chatId,
      parent.id,
      parent.rootRunId,
      bot.id,
      'owner',
      'card-1',
      `${MARK} brief`,
      Date.now() + 60_000,
    );
  h.db
    .prepare('INSERT INTO helper_reports VALUES (?,?,?,?,?,?,?,?)')
    .run(research.id, parent.id, bot.id, 'owner', `${MARK} research report`, '[]', '[]', 1);
  const wake = await h.runtime.createChat(bot.id, 'Wake: Chase the council', null, 'owner');
  h.runtime.store.setThread(wake.id, bot.id, 'task', 'account:owner');
  const elsewhere = await h.runtime.createChat(bot.id, 'A chat about the garden', null, 'owner');
  h.plan.current = () => undefined;
  for (const chat of [wake, elsewhere])
    assert.equal(
      (
        await (
          await h.runtime.submit(chat.id, 'Some words', randomUUID(), null, {
            source: 'internal',
            account: 'owner',
          })
        ).wait(ctx)
      ).status,
      'done',
    );
  const untouched = () =>
    [wake.id, elsewhere.id].map((id) => [
      h.db.prepare('SELECT title FROM chats WHERE id=?').get(id)!.title,
      h.count('SELECT COUNT(*) AS n FROM runs WHERE chatId=?', id),
      h.piCount('entries', id),
    ]);
  const before = untouched();

  const cleared = await h.clear(bot.id);
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
  assert.equal(cleared.body.data.chats, 2, 'the helper chat and the research chat');
  for (const id of [helperChat, research.id]) {
    assert.equal(
      h.db.prepare('SELECT title FROM chats WHERE id=?').get(id)!.title,
      '',
      'the task it was given is not left in its label',
    );
    assert.equal(
      h.count('SELECT COUNT(*) AS n FROM helper_reports WHERE chatId=?', id) +
        h.count('SELECT COUNT(*) AS n FROM runs WHERE chatId=?', id) +
        h.piCount('entries', id),
      0,
    );
  }
  assert.equal(
    h.count('SELECT COUNT(*) AS n FROM public_research_contexts WHERE chatId=?', research.id),
    0,
  );
  assert.deepEqual(untouched(), before, 'a wake chat and another root chat are left alone');
  const seen: string[] = [];
  for (const { name } of h.db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '%_fts%'",
    )
    .all() as { name: string }[]) {
    for (const row of h.db.prepare(`SELECT * FROM "${name}"`).all())
      if (JSON.stringify(row).includes(MARK)) {
        seen.push(name);
        break;
      }
  }
  assert.deepEqual(seen, [], 'no table of the app holds the helper’s words');
  assert.equal(
    h.db.prepare('SELECT COUNT(*) AS n FROM chats WHERE title LIKE ?').get(`%${MARK}%`)!.n,
    0,
  );
  for (const table of ['entries', 'tasks', 'submissions', 'documents'])
    assert.equal(
      h.pi().prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE record LIKE ?`).get(`%${MARK}%`)!.n,
      0,
      `Pi ${table}`,
    );
  assert.ok(
    !(await h.runtime.exportBot({ botId: bot.id, account: 'owner' })).markdown.includes(MARK),
    'the bot export',
  );
  const before2 = h.contexts.length;
  await h.say('owner', chatId, 'A first message after the clear');
  assert.ok(!h.contexts.slice(before2).join('\n').includes(MARK), 'the next turn’s prompt');
});

test('a reminder and an ordinary schedule behave the same after a clear: the reminder still offers no tool, the schedule the same tools as before, and both deliver', async (t) => {
  const h = await household(t);
  const bot = await h.make('Colleague');
  const chatId = await h.desk(bot.id);
  h.plan.current = (call) => {
    if (!call.input.includes('Scheduled task')) return undefined;
    const reminding = call.input.includes('Reminder:');
    if (call.step === 0)
      return {
        tool: [
          'remember',
          {
            note: {
              title: `written-${reminding ? 'by-reminder' : 'by-schedule'}`,
              body: 'a scheduled turn acted',
            },
          },
        ],
      };
    return call.step === 1 && !reminding
      ? {
          tool: [
            'run_outcome',
            { outcome: 'done', reason: 'Checked.', evidence: 'Looked at the oven.' },
          ],
        }
      : { text: 'Time to stretch.' };
  };
  const seed = h.runtime.store.beginRun(chatId, 'reminder-person', null)!;
  h.runtime.requesters.recordRun(seed.id, 'owner');
  h.runtime.reminderRequests.record(seed, 'Remind me to stretch every 5 minutes', 'owner');
  const reminder = h.runtime.reminderRequests.complete(seed.id).schedule!;
  h.runtime.store.finishRun(seed.id, 'completed');
  const ordinary = h.runtime.automation.create(
    { chatId, prompt: 'Check the oven', spec: { type: 'interval', minutes: 5 } },
    { reviewed: true, account: 'owner' },
  );
  h.db
    .prepare(
      "INSERT INTO reminder_requests(runId,chatId,body,spec,status,scheduleId,created) VALUES ('stale-run',?,'zebracrossing stretch','{\"type\":\"interval\",\"minutes\":5}','pending',NULL,1)",
    )
    .run(chatId);
  const occurrence = async (schedule: { id: string }) => {
    const before = h.offered.length;
    h.db.prepare('UPDATE schedules SET nextDue=? WHERE id=?').run(Date.now() - 1, schedule.id);
    await h.runtime.automation.tick();
    const row = () =>
      h.db
        .prepare(
          'SELECT * FROM schedule_runs WHERE scheduleId=? ORDER BY created DESC, rowid DESC LIMIT 1',
        )
        .get(schedule.id);
    await until(() => row() && !['prepared', 'running'].includes(row()!.status as string), 8000);
    await until(() => !h.runtime.store.run(row()!.taskChatId as string), 8000);
    const delivered = row()!;
    return {
      status: delivered.status,
      origin: h.db.prepare('SELECT source FROM run_origins WHERE runId=?').get(delivered.runId!)
        ?.source,
      tools: Math.max(0, ...h.offered.slice(before).map((tools) => tools.length)),
      replies: (await h.runtime.transcript(chatId)).entries.filter(
        (entry) => entry.kind === 'botroom.schedule-reply',
      ).length,
    };
  };
  const first = { reminder: await occurrence(reminder), ordinary: await occurrence(ordinary) };
  assert.deepEqual(
    [first.reminder.status, first.reminder.origin, first.reminder.tools],
    ['delivered', 'reminder', 0],
    'a reminder is notification-only before the clear',
  );
  assert.equal(first.ordinary.status, 'delivered');
  assert.ok(first.ordinary.tools > 0 && first.ordinary.origin === 'internal');
  const memories = () =>
    h.runtime.knowledge
      .records()
      .filter((note) => note.botId === bot.id && JSON.stringify(note).includes('written-by'))
      .map((note) => note.title);
  assert.deepEqual(
    memories(),
    ['written-by-schedule'],
    'the ordinary schedule may remember; the reminder may not',
  );

  assert.equal((await h.clear(bot.id)).status, 200);
  const second = { reminder: await occurrence(reminder), ordinary: await occurrence(ordinary) };
  assert.deepEqual(
    [second.reminder.status, second.reminder.origin, second.reminder.tools],
    ['delivered', 'reminder', 0],
    'the reminder is still notification-only',
  );
  assert.deepEqual(
    [second.ordinary.status, second.ordinary.origin, second.ordinary.tools],
    ['delivered', 'internal', first.ordinary.tools],
    'the ordinary schedule is offered what it was before',
  );
  assert.equal(
    second.reminder.replies,
    1,
    'the reminder’s result reached the conversation; the replies from before the clear are gone',
  );
  assert.deepEqual(memories(), ['written-by-schedule'], 'still, the reminder wrote nothing');
  assert.equal(
    h.count('SELECT COUNT(*) AS n FROM reminder_requests WHERE scheduleId=?', reminder.id),
    1,
    'the request that makes the schedule a reminder stays',
  );
  assert.equal(
    h.count("SELECT COUNT(*) AS n FROM reminder_requests WHERE runId='stale-run'"),
    0,
    'a request with no schedule goes',
  );
});

test('a failure inside the app transaction after Pi’s rows are gone can be retried with the same operation, and Stop works in between', async (t) => {
  const h = await household(t);
  const bot = await h.make('Planner'),
    helper = await h.make('Helper');
  const chatId = await delegating(h, bot, helper);
  h.plan.current = () => undefined;
  const delegated = h.runtime.store
    .chats()
    .find((chat) => chat.rootId === chatId && chat.id !== chatId)!;
  assert.ok(h.piCount('entries', delegated.id) > 0);
  h.db.exec(
    "CREATE TRIGGER boom BEFORE DELETE ON journal_entries BEGIN SELECT RAISE(ABORT, 'disk trouble'); END",
  );
  const operationId = randomUUID();
  const first = await h.clear(bot.id, operationId);
  assert.notEqual(first.status, 200, 'the injected failure ends the first attempt');
  assert.ok(
    h.count('SELECT COUNT(*) AS n FROM runs WHERE chatId=?', chatId) > 0,
    'the app rows rolled back',
  );
  assert.equal(
    h.piCount('entries', delegated.id) + h.piCount('entries', chatId),
    0,
    'while Pi’s rows are already gone',
  );
  await h.runtime.stop(chatId);
  await h.runtime.stop(delegated.id);
  h.db.exec('DROP TRIGGER boom');
  const retry = await h.clear(bot.id, operationId);
  assert.equal(retry.status, 200, JSON.stringify(retry.body));
  assert.equal(retry.body.data.replayed, false);
  assert.equal(h.count('SELECT COUNT(*) AS n FROM runs WHERE chatId=?', chatId), 0);
  assert.equal((await h.clear(bot.id, randomUUID())).status, 200, 'a new operation also works');
  assert.equal((await h.clear(bot.id, operationId)).body.data.replayed, true);
  assert.equal(
    (await h.say('owner', chatId, 'Are you still there?')).status,
    'done',
    'and the conversation answers',
  );
});

async function sharedNote(h: Household, bot: { id: string }, chatId: string, title: string) {
  const note = h.runtime.knowledge.save(bot.id, {
    note: { title, body: `${title}: serviced on the 4th.`, type: 'fact', tags: [], links: [] },
  });
  const card = h.runtime.knowledge.shareRequest(
    chatId,
    note.id,
    note.revision,
    `share-${title}`,
    Date.now() + 60_000,
  );
  h.runtime.policy.decideCard({
    id: card.id,
    fingerprint: (card as PolicyCard).fingerprint,
    decision: 'allow',
  });
  return { note: h.runtime.knowledge.records().find((record) => record.id === note.id), card };
}

test('a nightly Dreaming pass that read the cleared conversation through another chat goes, and a pass that did not stays', async (t) => {
  const h = await household(t, {
    dreamGenerate: async () =>
      '{"notes":[],"reason":"The person asked about the zebracrossing receipt."}',
  });
  const bot = await h.make('Butler');
  const chatId = await h.desk(bot.id);
  await h.say('owner', chatId, 'Please chase the zebracrossing receipt.');
  const wake = await h.runtime.createChat(bot.id, 'Wake: Chase the council', null, 'owner');
  h.runtime.store.setThread(wake.id, bot.id, 'task', 'account:owner');
  const job = h.runtime.dream.start({ chatId: wake.id, requestId: 'nightly-1' }, { kind: 'owner' });
  await h.runtime.dream.wait(job.id);
  const stored = () => h.runtime.dream.job(job.id);
  assert.ok(
    stored()!.window!.some((source) => source.chatId === chatId),
    'the pass read the desk',
  );
  assert.ok(JSON.stringify(stored()!.report).includes('zebracrossing'));
  assert.ok(
    JSON.stringify((await h.runtime.snapshot(chatId, 'owner')).dream!.jobs).includes(
      'zebracrossing',
    ),
    'the desk snapshot returns it before the clear',
  );
  h.db
    .prepare(
      "INSERT INTO dream_jobs VALUES ('dream-other',?,?,'dr-other','completed',1,2,'{}',?,'{}','{\"reason\":\"Only the wake chat.\"}')",
    )
    .run(bot.id, wake.id, JSON.stringify([{ chatId: wake.id }]));
  h.db.prepare("INSERT INTO dream_effects VALUES ('effect-a',?,'applied','{}')").run(job.id);
  h.db.prepare("INSERT INTO dream_effects VALUES ('effect-b','dream-other','applied','{}')").run();
  assert.equal((await h.clear(bot.id)).status, 200);
  assert.equal(
    h.runtime.dream.job(job.id),
    undefined,
    'the pass that read the cleared conversation is gone',
  );
  assert.equal(
    h.count('SELECT COUNT(*) AS n FROM dream_effects WHERE jobId=?', job.id) +
      h.count('SELECT COUNT(*) AS n FROM dream_metadata WHERE jobId=?', job.id) +
      h.count('SELECT COUNT(*) AS n FROM dream_requests WHERE jobId=?', job.id),
    0,
    'with its child rows',
  );
  assert.equal(
    h.count("SELECT COUNT(*) AS n FROM dream_jobs WHERE id='dream-other'") +
      h.count("SELECT COUNT(*) AS n FROM dream_effects WHERE jobId='dream-other'"),
    2,
    'a pass that never read the conversation stays',
  );
  assert.ok(
    !JSON.stringify((await h.runtime.snapshot(chatId, 'owner')).dream!.jobs).includes(
      'zebracrossing',
    ),
    'the desk snapshot returns nothing the person said',
  );
});

test('a Dreaming pass from another chat that is still thinking when the clear begins saves nothing from the cleared conversation', async (t) => {
  let begin!: (value?: unknown) => void, release!: (value?: unknown) => void;
  const begun = new Promise((resolve) => {
      begin = resolve;
    }),
    gate = new Promise((resolve) => {
      release = resolve;
    });
  const h = await household(t, {
    dreamGenerate: async () => {
      begin();
      await gate;
      return '{"notes":[{"title":"Zebra receipt","body":"The council wants the zebracrossing receipt.","sources":[0]}],"reason":"Saved explicit learning."}';
    },
  });
  const bot = await h.make('Butler');
  const chatId = await h.desk(bot.id);
  await h.say('owner', chatId, 'Please chase the zebracrossing receipt.');
  const wake = await h.runtime.createChat(bot.id, 'Wake: Chase the council', null, 'owner');
  h.runtime.store.setThread(wake.id, bot.id, 'task', 'account:owner');
  const job = h.runtime.dream.start(
    { chatId: wake.id, requestId: 'nightly-late' },
    { kind: 'owner' },
  );
  await begun;
  assert.equal((await h.clear(bot.id)).status, 200);
  release();
  await h.runtime.dream.wait(job.id).catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(
    h.runtime.knowledge
      .records()
      .filter((note) => note.botId === bot.id)
      .map((note) => note.title),
    [],
    'no note was saved after the clear',
  );
  assert.equal(h.runtime.dream.job(job.id), undefined, 'and the pass left no row');
});

test('a reminder and a shared-note card made before a clear are not served in the emptied conversation, and ones made after it are', async (t) => {
  const h = await household(t);
  const bot = await h.make('Colleague');
  const chatId = await h.desk(bot.id);
  const remind = (text: string) => {
    const seed = h.runtime.store.beginRun(chatId, `reminder-${randomUUID()}`, null)!;
    h.runtime.requesters.recordRun(seed.id, 'owner');
    h.runtime.reminderRequests.record(seed, text, 'owner');
    const { schedule } = h.runtime.reminderRequests.complete(seed.id);
    h.runtime.store.finishRun(seed.id, 'completed');
    return schedule!;
  };
  const reminder = remind('Remind me to stretch every 5 minutes');
  const shared = await sharedNote(h, bot, chatId, 'Boiler');
  const forgotten = await sharedNote(h, bot, chatId, 'Drain');
  h.runtime.knowledge.retire(bot.id, {
    id: forgotten.note!.id,
    expectedRevision: forgotten.note!.revision,
  });
  const state = async () =>
    (await h.call(`/api/v1/workspace?chat=${chatId}`, { auth: h.owner })).body.data;
  const before = await state();
  assert.equal(before.reminderRequests.length, 1, 'the reminder is served before the clear');
  assert.ok(
    before.policyCards.some((card: { id: string }) => card.id === shared.card.id),
    'and the share card',
  );
  assert.equal((await h.clear(bot.id)).status, 200);
  const after = await state();
  assert.deepEqual(
    [
      after.reminderRequests.length,
      after.policyCards.filter((card: { id: string }) => card.id === shared.card.id).length,
    ],
    [0, 0],
    'neither is served in the emptied conversation',
  );
  assert.equal(
    h.count('SELECT COUNT(*) AS n FROM reminder_requests WHERE scheduleId=?', reminder.id),
    1,
    'though the reminder’s request keeps limiting its schedule',
  );
  const kept = h.db
    .prepare('SELECT id FROM policy_cards')
    .all()
    .map((row) => row.id);
  assert.deepEqual(
    [kept.includes(forgotten.card.id), kept.includes(shared.card.id)],
    [false, true],
    'the card of a forgotten note goes; the card a live shared note names as its review stays',
  );
  assert.ok(
    !JSON.stringify(after).includes('Drain'),
    'the snapshot holds nothing of the forgotten note',
  );
  h.runtime.knowledge.recoverReviews();
  await new Promise((resolve) => setTimeout(resolve, 5));
  remind('Remind me to drink water every 10 minutes');
  const fresh = await sharedNote(h, bot, chatId, 'Gutter');
  const later = await state();
  assert.deepEqual(
    [
      later.reminderRequests.length,
      later.policyCards.some((card: { id: string }) => card.id === fresh.card.id),
      later.policyCards.some((card: { id: string }) => card.id === shared.card.id),
    ],
    [1, true, false],
    'a card made after the clear shows',
  );
});
