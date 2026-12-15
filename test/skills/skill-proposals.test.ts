import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { untimed } from '../fixtures/untimed.ts';
import { viaV1 } from '../support/surface-client.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';

import type { AssistantMessage, ToolResultMessage } from '@earendil-works/pi-ai';
import type { Access } from '../../server/access/index.ts';
import type { ScriptedCall } from '../support/run-tools-fixture.ts';

type Call = { input: string; results: ToolResultMessage[] };

const B = 'account:b-account';
const DRAFT = {
  name: 'Weekly Review',
  description: 'Use when asked to run the weekly review.',
  body: 'List wins.\nList blockers.',
  files: [{ path: 'references/template.md', text: '# Template' }],
};

function models(plans: Map<string, ScriptedCall[]>, calls: Call[]) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    context = { ...context, messages: untimed(context.messages) };
    const last = context.messages.findLastIndex((x) => x.role === 'user');
    const input = JSON.stringify(context.messages[last]?.content);
    const results = context.messages.slice(last + 1).filter((x) => x.role === 'toolResult');
    calls.push({ input, results });
    const step = ([...plans.entries()].find(([key]) => input.includes(key))?.[1] ?? [])[
      results.length
    ];
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: step
        ? [{ type: 'toolCall', id: randomUUID(), name: step[0], arguments: step[1] }]
        : [{ type: 'text', text: 'Done.' }],
      stopReason: step ? 'toolUse' : 'stop',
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
    queueMicrotask(() => {
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
    });
    return stream;
  };
  return m;
}
const resultText = (call: Call | undefined) =>
  call?.results
    .at(-1)
    ?.content?.map((c) => (c as { text?: string }).text)
    .join('') ?? '';

async function setup(t: TestContext) {
  const plans = new Map<string, ScriptedCall[]>(),
    calls: Call[] = [],
    dir = await mkdtemp(join(tmpdir(), 'botroom-skill-proposals-'));
  const admitted: { chatId: string; source: string }[] = [];
  const runtime = await createRuntime(dir, {
    beforeAdmission: ({ chatId, source }) => {
      admitted.push({ chatId, source });
    },
    models: models(plans, calls),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
  });
  const access = fake<Access>({
    identity: async (headers) => ({
      accountId: (headers as Record<string, string>)['x-test-account']!,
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
  const call = async (who: string, path: string, body?: unknown) => {
    const res = await viaV1(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json', 'x-test-account': who },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  const send = async (chatId: string, text: string, account: string, source = 'owner') =>
    (
      await runtime.submit(chatId, text, randomUUID(), null, {
        source,
        ...(source === 'owner' ? { words: 'person' } : {}),
        account,
      })
    ).wait(ctx);
  const state = async (who: string, chatId: string) =>
    (await call(who, `/api/state?chat=${chatId}`)).body;
  return { runtime, plans, calls, call, send, state, admitted };
}
const draftOf = async (f: Awaited<ReturnType<typeof setup>>, who: string, chatId: string) =>
  (await f.state(who, chatId)).skillProposals;

test('a person asks, the bot drafts, nothing is active until they approve; editing first, then approving saves the edited skill as theirs', async (t) => {
  const f = await setup(t),
    bot = f.runtime.createBot({ name: 'Helper' }),
    chat = await f.runtime.createChat(bot.id, 'Chat', null, 'owner');
  const reference = '# Commands\n' + 'mxr records list\n'.repeat(1300);
  assert.ok(Buffer.byteLength(reference) > 16384 && Buffer.byteLength(reference) < 65536);
  const files = [{ path: 'references/commands.md', text: reference }];
  f.plans.set('save that as a skill', [['propose_skill', { ...DRAFT, files }]]);
  await f.send(chat.id, 'save that as a skill', 'owner');
  const result = JSON.parse(
    resultText(f.calls.find((c) => c.input.includes('save that as a skill') && c.results.length)),
  );
  assert.equal(result.status, 'needs_input');
  assert.match(result.notice, /not saved or active/);
  let [card] = await draftOf(f, 'bk', chat.id);
  assert.deepEqual(
    [card.status, card.name, card.body, card.files.length, card.scope],
    [
      'pending',
      'Weekly Review',
      'List wins.\nList blockers.',
      1,
      { all: false, bots: { [bot.id]: true } },
    ],
  );
  assert.deepEqual(card.files, files);
  assert.deepEqual(f.runtime.skills.user.list('owner').skills, []);
  assert.ok(
    (await f.state('bk', chat.id)).attention.items.some(
      (i: { target: string }) => i.target === `skill-${card.id}`,
    ),
  );
  const fresh = await f.runtime.createChat(bot.id, 'Next', null, 'owner');
  f.plans.set('next question', []);
  await f.send(fresh.id, 'next question', 'owner');
  assert.equal(
    f.runtime.skills.inspect(bot.id, fresh.id).runs[0]!.selection.filter((s) => s.owner === 'yours')
      .length,
    0,
  );
  const approved = await f.call('bk', `/api/v1/skill-drafts/${card.id}/approve`, {
    chatId: chat.id,
    edit: { name: 'Friday Review', body: 'Wins only.', scope: { all: true, bots: {} } },
  });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  assert.equal(approved.body.data.status, 'approved');
  const [skill] = f.runtime.skills.user.list('owner').skills;
  assert.deepEqual(
    [skill!.name, skill!.modelId, skill!.state, skill!.scope.all],
    ['Friday Review', 'user:friday-review', 'active', true],
  );
  assert.equal(f.runtime.skills.user.get('owner', skill!.id).body, 'Wins only.');
  assert.deepEqual(f.runtime.skills.user.get('owner', skill!.id).fileText, [
    { path: 'references/commands.md', text: reference },
  ]);
  const again = await f.call('bk', `/api/v1/skill-drafts/${card.id}/approve`, { chatId: chat.id });
  assert.equal(again.status, 200);
  assert.equal(f.runtime.skills.user.list('owner').skills.length, 1);
  assert.equal(
    (await f.call('bk', `/api/v1/skill-drafts/${card.id}/reject`, { chatId: chat.id })).status,
    400,
  );
  [card] = await draftOf(f, 'bk', chat.id);
  assert.deepEqual([card.status, card.skillId], ['approved', skill!.id]);
  const after = await f.runtime.createChat(bot.id, 'After', null, 'owner');
  await f.send(after.id, 'one more', 'owner');
  assert.deepEqual(
    f.runtime.skills
      .inspect(bot.id, after.id)
      .runs[0]!.selection.filter((s) => s.owner === 'yours')
      .map((s) => s.id),
    ['user:friday-review'],
  );
});

test('rejecting leaves no skill; the draft cannot then be approved', async (t) => {
  const f = await setup(t),
    bot = f.runtime.createBot({ name: 'Helper' }),
    chat = await f.runtime.createChat(bot.id, 'Chat', null, 'owner');
  f.plans.set('save that as a skill', [['propose_skill', { ...DRAFT, allBots: true }]]);
  await f.send(chat.id, 'save that as a skill', 'owner');
  const [card] = await draftOf(f, 'bk', chat.id);
  assert.deepEqual(card.scope, { all: true, bots: {} });
  assert.equal(
    (await f.call('bk', `/api/v1/skill-drafts/${card.id}/reject`, { chatId: chat.id })).body.data
      .status,
    'rejected',
  );
  assert.equal(
    (await f.call('bk', `/api/v1/skill-drafts/${card.id}/approve`, { chatId: chat.id })).status,
    400,
  );
  assert.deepEqual(f.runtime.skills.user.list('owner').skills, []);
  assert.ok(
    !(await f.state('bk', chat.id)).attention.items.some(
      (i: { target: string }) => i.target === `skill-${card.id}`,
    ),
  );
});

test('a draft is refused on scheduled, continued and delegated turns, and nothing is created', async (t) => {
  const f = await setup(t),
    bot = f.runtime.createBot({ name: 'Helper' }),
    other = f.runtime.createBot({ name: 'Other' });
  const chat = await f.runtime.createChat(bot.id, 'Chat', null, 'owner');
  f.plans.set('scheduled save', [['propose_skill', DRAFT]]);
  f.plans.set('continued save', [['propose_skill', DRAFT]]);
  await f.send(chat.id, 'scheduled save', 'owner', 'reminder').catch(() => {});
  await f.send(chat.id, 'continued save', 'owner', 'internal');
  assert.match(
    resultText(f.calls.find((c) => c.input.includes('continued save') && c.results.length)),
    /own message to you in this conversation/,
  );
  f.plans.set('delegate a draft', [['message_bot', { bot: 'Other', message: 'child drafts now' }]]);
  f.plans.set('child drafts now', [['propose_skill', DRAFT]]);
  await f.send(chat.id, 'delegate a draft', 'owner');
  assert.match(
    resultText(f.calls.find((c) => c.input.includes('child drafts now') && c.results.length)),
    /not in delegated, scheduled or continued work/,
  );
  for (const c of [chat, ...f.runtime.store.chats().filter((x) => x.parentId)])
    assert.deepEqual(f.runtime.skillProposals.all(c.id), []);
  assert.equal(f.runtime.skillProposals.pending().length, 0);
  void other;
});

test('another account cannot see, approve, reject or be told about my draft; the skill lands in the requester’s account', async (t) => {
  const f = await setup(t),
    bot = f.runtime.createBot({ name: 'Shared' });
  f.runtime.store.db
    .prepare("INSERT INTO bot_shares VALUES (?,?,'owner',?)")
    .run(bot.id, B, Date.now());
  const mine = await f.runtime.createChat(bot.id, 'Mine', null, 'owner'),
    hers = await f.runtime.createChat(bot.id, 'Hers', null, B);
  f.plans.set('draft for me', [['propose_skill', DRAFT]]);
  f.plans.set('draft for her', [['propose_skill', { ...DRAFT, name: 'Her Review' }]]);
  await f.send(mine.id, 'draft for me', 'owner');
  await f.send(hers.id, 'draft for her', B);
  const [a] = await draftOf(f, 'bk', mine.id),
    [b] = await draftOf(f, 'b-account', hers.id);
  assert.equal((await f.call('b-account', `/api/state?chat=${mine.id}`)).status, 404);
  for (const op of ['approve', 'reject']) {
    assert.equal(
      (await f.call('b-account', `/api/v1/skill-drafts/${a.id}/${op}`, { chatId: mine.id })).status,
      404,
      op,
    );
    assert.equal(
      (await f.call('b-account', `/api/v1/skill-drafts/${a.id}/${op}`, { chatId: hers.id })).status,
      404,
      op,
    );
  }
  assert.equal((await draftOf(f, 'bk', mine.id))[0].status, 'pending');
  assert.equal((await f.call('bk', `/api/state?chat=${hers.id}`)).status, 404);
  assert.throws(
    () => f.runtime.skillProposals.approve({ id: b.id, chatId: hers.id }, 'owner'),
    /not found/,
  );
  assert.ok(
    !(await f.state('bk', mine.id)).attention.items.some(
      (i: { target: string }) => i.target === `skill-${b.id}`,
    ),
  );
  assert.ok(
    !(await f.state('b-account', hers.id)).attention.items.some(
      (i: { target: string }) => i.target === `skill-${a.id}`,
    ),
  );
  assert.ok(
    (await f.state('b-account', hers.id)).attention.items.some(
      (i: { target: string }) => i.target === `skill-${b.id}`,
    ),
  );
  assert.equal(
    (await f.state('b-account', hers.id)).attention.count,
    1,
    'the snapshot carries the one count of what waits on her',
  );
  assert.equal(
    (await f.call('b-account', `/api/v1/skill-drafts/${b.id}/approve`, { chatId: hers.id })).status,
    200,
  );
  assert.deepEqual(
    f.runtime.skills.user.list(B).skills.map((s) => s.name),
    ['Her Review'],
  );
  const [saved] = f.runtime.skills.user.list(B).skills;
  assert.deepEqual(f.runtime.skills.user.get(B, saved!.id).fileText, DRAFT.files);
  assert.deepEqual(f.runtime.skills.user.list('owner').skills, []);
});

test('a group-addressed turn is refused: the group runs the bot in a hidden chat with the asker’s own source and account, but it is the room’s turn', async (t) => {
  const f = await setup(t),
    bot = f.runtime.createBot({ name: 'Helper' });
  f.plans.set('group save a skill', [['propose_skill', DRAFT]]);
  const made = await f.call('bk', '/api/groups', {
    name: 'Trip',
    people: [B],
    botIds: [bot.id],
    persistent: false,
    actionId: 'group-skill-1',
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const sent = await f.call('bk', '/api/groups/message', {
    groupId: made.body.id,
    content: '@Helper group save a skill',
    requestId: 'group-skill-m1',
  });
  assert.equal(sent.status, 202, JSON.stringify(sent.body));
  const deadline = Date.now() + 8000;
  let refused;
  while (
    !(refused = f.calls.find((c) => c.input.includes('group save a skill') && c.results.length)) &&
    Date.now() < deadline
  )
    await new Promise((r) => setTimeout(r, 50));
  assert.ok(refused, 'the bot ran in the group');
  assert.match(resultText(refused), /not in a group/);
  const backing = f.runtime.groups.backingChat(made.body.id, bot.id);
  assert.ok(f.runtime.groups.groupOfChat(backing!));
  assert.deepEqual(
    f.admitted.filter((turn) => turn.chatId === backing).map((turn) => turn.source),
    ['owner'],
  );
  assert.deepEqual(f.runtime.skillProposals.all(backing!), []);
  assert.equal(f.runtime.skillProposals.pending().length, 0);
  assert.deepEqual(f.runtime.skills.user.list('owner').skills, []);
  const chat = await f.runtime.createChat(bot.id, 'Alone', null, 'owner');
  f.plans.set('save that as a skill', [['propose_skill', DRAFT]]);
  await f.send(chat.id, 'save that as a skill', 'owner');
  assert.equal(f.runtime.skillProposals.all(chat.id).length, 1);
});

test('a draft that names a skill the person already has proposes a change, shows the old text, and approving writes a new version of the same skill', async (t) => {
  const f = await setup(t),
    bot = f.runtime.createBot({ name: 'Helper' }),
    chat = await f.runtime.createChat(bot.id, 'Chat', null, 'owner');
  const theirs = f.runtime.skills.user.create(B, {
    ...DRAFT,
    body: 'Private to Naledi.',
    actionId: 'seed-theirs',
  });
  const own = f.runtime.skills.user.create('owner', { ...DRAFT, actionId: 'seed-skill' });
  f.plans.set('same text', [['propose_skill', DRAFT]]);
  await f.send(chat.id, 'same text', 'owner');
  assert.equal((await draftOf(f, 'bk', chat.id)).length, 0);
  f.plans.set('tighten it', [['propose_skill', { ...DRAFT, body: 'Wins only.' }]]);
  await f.send(chat.id, 'tighten it', 'owner');
  const [card] = await draftOf(f, 'bk', chat.id);
  assert.deepEqual(
    [card.updates.version, card.updates.body, card.body, card.status],
    [1, 'List wins.\nList blockers.', 'Wins only.', 'pending'],
  );
  assert.equal(f.runtime.skills.user.get('owner', own.id).version, 1);
  const approved = await f.call('bk', `/api/v1/skill-drafts/${card.id}/approve`, {
    chatId: chat.id,
  });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  const saved = f.runtime.skills.user.get('owner', own.id);
  assert.deepEqual(
    [saved.version, saved.body, f.runtime.skills.user.list('owner').skills.length],
    [2, 'Wins only.', 1],
  );
  const untouched = f.runtime.skills.user.get(B, theirs.id);
  assert.deepEqual([untouched.version, untouched.body], [1, 'Private to Naledi.']);
});

test('a change drafted against an older version is refused once the skill moved on', async (t) => {
  const f = await setup(t),
    bot = f.runtime.createBot({ name: 'Helper' }),
    chat = await f.runtime.createChat(bot.id, 'Chat', null, 'owner');
  const own = f.runtime.skills.user.create('owner', { ...DRAFT, actionId: 'seed-skill' });
  f.plans.set('tighten it', [['propose_skill', { ...DRAFT, body: 'Wins only.' }]]);
  await f.send(chat.id, 'tighten it', 'owner');
  const [card] = await draftOf(f, 'bk', chat.id);
  f.runtime.skills.user.update('owner', {
    id: own.id,
    expectedRevision: own.revision,
    actionId: 'hand-edit-1',
    body: 'Changed by hand.',
  });
  const refused = await f.call('bk', `/api/v1/skill-drafts/${card.id}/approve`, {
    chatId: chat.id,
  });
  assert.equal(refused.status, 400);
  assert.match(JSON.stringify(refused.body), /changed after the draft/);
  assert.equal(f.runtime.skills.user.get('owner', own.id).body, 'Changed by hand.');
});

test('a draft nobody answers lapses in the sweep, leaves the attention list, and cannot be approved afterwards', async (t) => {
  const f = await setup(t),
    bot = f.runtime.createBot({ name: 'Helper' }),
    chat = await f.runtime.createChat(bot.id, 'Chat', null, 'owner');
  f.plans.set('save that as a skill', [['propose_skill', DRAFT]]);
  await f.send(chat.id, 'save that as a skill', 'owner');
  const [card] = await draftOf(f, 'bk', chat.id);
  assert.equal(card.expiresAt - card.created, 14 * 86_400_000);
  assert.equal(f.runtime.sweepRetention().skillProposals?.expired, 0);
  f.runtime.store.db
    .prepare('UPDATE skill_proposals SET expiresAt=? WHERE id=?')
    .run(Date.now() - 1, card.id);
  assert.equal(
    (await f.call('bk', `/api/v1/skill-drafts/${card.id}/approve`, { chatId: chat.id })).status,
    400,
  );
  assert.ok(
    !(await f.state('bk', chat.id)).attention.items.some(
      (i: { target: string }) => i.target === `skill-${card.id}`,
    ),
  );
  assert.equal(f.runtime.sweepRetention().skillProposals?.expired, 1);
  assert.equal((await draftOf(f, 'bk', chat.id))[0].status, 'expired');
  const lapsed = await f.call('bk', `/api/v1/skill-drafts/${card.id}/approve`, {
    chatId: chat.id,
  });
  assert.match(JSON.stringify(lapsed.body), /lapsed/);
  assert.deepEqual(f.runtime.skills.user.list('owner').skills, []);
});

test('lapsed drafts do not count toward the five pending drafts of a conversation (D-1051)', async (t) => {
  const f = await setup(t),
    bot = f.runtime.createBot({ name: 'Helper' }),
    chat = await f.runtime.createChat(bot.id, 'Chat', null, 'owner');
  for (let i = 0; i < 5; i++) {
    f.plans.set(`draft number ${i}`, [['propose_skill', { ...DRAFT, name: `Review ${i}` }]]);
    await f.send(chat.id, `draft number ${i}`, 'owner');
  }
  assert.equal((await draftOf(f, 'bk', chat.id)).length, 5);
  f.runtime.store.db.prepare('UPDATE skill_proposals SET expiresAt=?').run(Date.now() - 1);
  assert.equal(f.runtime.skillProposals.pending().length, 0);
  f.plans.set('a fresh draft', [['propose_skill', { ...DRAFT, name: 'Fresh' }]]);
  await f.send(chat.id, 'a fresh draft', 'owner');
  const answer = resultText(
    f.calls.find((c) => c.input.includes('a fresh draft') && c.results.length),
  );
  assert.equal((await draftOf(f, 'bk', chat.id)).length, 6, answer);
});
