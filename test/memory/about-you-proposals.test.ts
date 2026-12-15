import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import type { AssistantMessage, JsonObject } from '@earendil-works/pi-ai';

type DreamInput = { sources: { body: string; said?: unknown }[]; aboutYou?: string[] };

const SAID = 'I do the school run every weekday and my wife works nights.';
const FACT = 'Has a school-age child';
const requests: string[] = [];
let fact: { text: string; category: string; quote: string } | null = null;
const dreamInputs: DreamInput[] = [];

function models() {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    const messages = context.messages ?? [];
    const text = JSON.stringify(messages);
    requests.push(text);
    const last = [...messages].reverse().find((message) => message.role === 'user');
    const said = (
      typeof last?.content === 'string'
        ? last.content
        : (last?.content ?? []).map((part) => ('text' in part ? part.text : '')).join('')
    ).replace(/^\[sent[^\]]*\]\n/, '');
    const id = /about_you_proposals>\\nDreaming[\s\S]*?id\W+([0-9a-f-]{36})/.exec(text)?.[1];
    const done = messages.some(
      (message) =>
        message.role === 'toolResult' && message.toolName === 'decide_about_you_proposal',
    );
    let call: [string, JsonObject] | null = null;
    let reply = 'All right.';
    if (!done && id && /^yes/i.test(said))
      call = ['decide_about_you_proposal', { id, right: true }];
    else if (!done && id && /^no,/i.test(said))
      call = ['decide_about_you_proposal', { id, right: false }];
    else if (id && /^hello/i.test(said))
      reply =
        'I noticed you do the school run most mornings, so you have a child at school. Is that right?';
    else if (done) reply = 'Thanks.';
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: call
        ? [{ type: 'toolCall', id: randomUUID(), name: call[0], arguments: call[1] }]
        : [{ type: 'text', text: reply }],
      stopReason: call ? 'toolUse' : 'stop',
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

let shared: { runtime: Awaited<ReturnType<typeof createRuntime>>; dir: string } | undefined;
after(async () => {
  if (shared) {
    await shared.runtime.close();
    await rm(shared.dir, { recursive: true, force: true });
  }
});
let bots = 0;
async function world() {
  if (!shared) {
    const dir = await mkdtemp(join(tmpdir(), 'about-you-proposals-'));
    const runtime = await createRuntime(dir, {
      models: models(),
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
      dreamGenerate: async ({ input }) => {
        const seen = input as DreamInput;
        dreamInputs.push(seen);
        const index = seen.sources.findIndex((source) => source.body.includes(SAID));
        return JSON.stringify({
          notes: [],
          ...(fact && index >= 0 ? { facts: [{ ...fact, sources: [index] }] } : {}),
          reason: 'Scripted night.',
        });
      },
    });
    shared = { runtime, dir };
  }
  const { runtime } = shared;
  for (const table of ['memory_proposals', 'about_you', 'about_you_blocked', 'about_you_history'])
    runtime.store.db.exec(`DELETE FROM ${table}`);
  const bot = runtime.createBot(
    { name: `PA ${++bots}`, instructions: 'Personal assistant.' },
    'owner',
  );
  const chat = await runtime.createChat(bot.id, 'Desk', null, 'owner');
  const send = async (text: string, source: 'owner' | 'internal' = 'owner') =>
    (
      await runtime.submit(chat.id, text, randomUUID(), null, {
        source,
        ...(source === 'owner' ? { words: 'person' } : {}),
        account: 'owner',
      })
    ).wait(ctx);
  let night = 0;
  const dream = async () => {
    const done = await runtime.dream.wait(
      runtime.dream.start({ chatId: chat.id, requestId: `night-${++night}` }).id,
    );
    assert.ok(done, 'the pass ended');
    return done;
  };
  const rows = (status?: string) =>
    runtime.store.db
      .prepare(`SELECT * FROM memory_proposals WHERE botId=?${status ? ' AND status=?' : ''}`)
      .all(bot.id, ...(status ? [status] : [])) as Record<string, unknown>[];
  return { runtime, bot, chat, send, dream, rows };
}

const proposed = async (w: Awaited<ReturnType<typeof world>>) => {
  fact = { text: FACT, category: 'family', quote: 'I do the school run every weekday' };
  await w.send(SAID);
  const done = await w.dream();
  return done;
};

test(
  'the bot asks as a friend, the person says yes, and About you keeps the line with its source and an Undo',
  { timeout: 60000 },
  async () => {
    const w = await world();
    const done = await proposed(w);
    assert.equal(done.status, 'completed');
    assert.equal(w.runtime.aboutYou.view('owner').entries.length, 0);
    const [pending] = w.rows('pending');
    assert.ok(pending, 'one pending proposal');
    assert.equal(pending.kind, 'profile');
    assert.equal(pending.sensitivity, 'S2');
    assert.equal(pending.evidence, 'I do the school run every weekday');
    assert.equal(
      Number(pending.expiresAt) - Number(pending.createdAt),
      14 * 86_400_000,
      'it lapses after 14 days',
    );
    const sent = dreamInputs.at(-1)!;
    assert.ok(
      sent.sources.every((source) => !('said' in source)),
      'the model is not sent a second copy of the person’s words',
    );
    assert.deepEqual(sent.aboutYou, [], 'the model is told what About you already holds');
    assert.equal(done.report.facts?.[0]?.status, 'proposed');
    const from = requests.length;
    await w.send('hello');
    const asked = requests.slice(from).find((text) => /about_you_proposals>\\n[A-Z]/.test(text));
    assert.ok(asked, 'the prompt carries the proposal');
    assert.match(asked, /Has a school-age child/);
    assert.doesNotMatch(
      JSON.stringify(w.runtime.aboutYou.promptBlock('owner')),
      /school-age/,
      'a pending line is not in About you',
    );
    await w.send('yes, that is right');
    const [line] = w.runtime.aboutYou.view('owner').entries;
    assert.ok(line, 'the line was written');
    assert.equal(line.text, FACT);
    assert.equal(line.origin, 'dream');
    assert.equal(line.quote, 'I do the school run every weekday');
    assert.equal(line.botId, w.bot.id);
    assert.equal(line.chatId, w.chat.id);
    assert.deepEqual(
      w.runtime.aboutYou.savedIn('owner', w.chat.id).map((saved) => saved.id),
      [line.id],
      'the chat shows it with Undo',
    );
    const [row] = w.rows('accepted');
    assert.ok(row);
    assert.equal(row.evidence, '', 'the decided row keeps no words');
    assert.equal(row.chatId, '');
    assert.equal(w.rows('pending').length, 0);
    w.runtime.aboutYou.remove('owner', { id: line.id, expectedRevision: line.revision });
    await w.send(`${SAID} Again.`);
    const second = await w.dream();
    assert.equal(
      second.report.facts?.[0]?.status,
      'blocked',
      'an undone line is not proposed again',
    );
  },
);

test(
  'Not true blocks that wording, so a later night does not propose it again',
  { timeout: 60000 },
  async () => {
    const w = await world();
    await proposed(w);
    await w.send('hello');
    await w.send('no, that is not true');
    assert.equal(w.runtime.aboutYou.view('owner').entries.length, 0);
    const [row] = w.rows('rejected');
    assert.ok(row);
    assert.equal(row.changeJson, '{}');
    const blocked = w.runtime.store.db
      .prepare('SELECT COUNT(*) AS n FROM about_you_blocked WHERE account=?')
      .get('owner') as { n: number };
    assert.equal(blocked.n, 1, 'the wording is kept only as a salted hash, with Forget');
    assert.doesNotMatch(JSON.stringify(row), /school/);
    await w.send(`${SAID} Again.`);
    const again = await w.dream();
    assert.equal(again.report.facts?.[0]?.status, 'blocked');
    assert.equal(w.rows('pending').length, 0);
    fact = { ...fact!, text: `  ${FACT.toUpperCase()}  ` };
    await w.send(`${SAID} Third.`);
    const third = await w.dream();
    assert.equal(third.report.facts?.[0]?.status, 'blocked', 'case and spacing do not get past it');
  },
);

test('a wording the person forgot is never proposed', { timeout: 60000 }, async () => {
  const w = await world();
  fact = { text: FACT, category: 'family', quote: 'I do the school run every weekday' };
  const added = w.runtime.aboutYou.add('owner', { text: FACT, category: 'family' });
  w.runtime.aboutYou.forget('owner', { id: added.id, expectedRevision: added.revision });
  await w.send(SAID);
  const done = await w.dream();
  assert.equal(done.report.facts?.[0]?.status, 'blocked');
  assert.equal(w.rows().length, 0);
});

test('a fact About you already holds is not proposed', { timeout: 60000 }, async () => {
  const w = await world();
  fact = { text: FACT, category: 'family', quote: 'I do the school run every weekday' };
  w.runtime.aboutYou.add('owner', { text: FACT, category: 'family' });
  await w.send(SAID);
  const done = await w.dream();
  assert.equal(done.report.facts?.[0]?.status, 'known');
  assert.equal(w.rows().length, 0);
});

test(
  'a proposal lapses after 14 days and the sweep deletes the decided rows after 90',
  { timeout: 60000 },
  async () => {
    const w = await world();
    await proposed(w);
    const proposals = w.runtime.memoryProposals;
    const real = proposals.now;
    const day = 86_400_000;
    proposals.now = () => real() + 14 * day + 1;
    assert.deepEqual(
      proposals.pending(w.chat.id, 'owner'),
      [],
      'a lapsed proposal is no longer raised',
    );
    const from = requests.length;
    await w.send('hello');
    assert.ok(
      requests.slice(from).every((text) => !/about_you_proposals>\\nDreaming/.test(text)),
      'a lapsed proposal is not in the prompt',
    );
    assert.deepEqual(w.runtime.sweepRetention().proposals, { expired: 1, deleted: 0 });
    const [row] = w.rows('expired');
    assert.ok(row);
    assert.equal(row.evidence, '');
    proposals.now = () => real() + 14 * day + 90 * day + 2;
    assert.deepEqual(proposals.expire(), { expired: 0, deleted: 1 });
    proposals.now = real;
    assert.equal(w.rows().length, 0);
  },
);

test('an automatic run cannot answer for the person', { timeout: 60000 }, async () => {
  const w = await world();
  await proposed(w);
  await w.send('yes, please', 'internal');
  assert.equal(w.runtime.aboutYou.view('owner').entries.length, 0);
  assert.equal(w.rows('pending').length, 1);
  const entries = (await w.runtime.monitor(w.chat.id)).entries;
  const result = entries
    .flatMap((entry) => entry.model ?? [])
    .find(
      (message) =>
        message.role === 'toolResult' && message.toolName === 'decide_about_you_proposal',
    );
  assert.ok(result, 'the model tried the tool');
  assert.match(JSON.stringify(result.content), /own message/);
});

test('a quiet night proposes nothing and says nothing', { timeout: 60000 }, async () => {
  const w = await world();
  fact = null;
  await w.send('Thanks, that is all for today.');
  const before = (await w.runtime.monitor(w.chat.id)).entries.length;
  const done = await w.dream();
  assert.equal(done.report.facts, undefined);
  assert.equal(w.rows().length, 0);
  assert.equal(
    (await w.runtime.monitor(w.chat.id)).entries.length,
    before,
    'the conversation has no new message',
  );
});

test(
  'a fact quoted from the bot’s words, not the person’s, ends the pass with nothing proposed',
  { timeout: 60000 },
  async () => {
    const w = await world();
    fact = { text: FACT, category: 'family', quote: 'All right.' };
    await w.send(SAID);
    const done = await w.dream();
    assert.notEqual(done.status, 'completed');
    assert.equal(done.report.failure?.category, 'invalid_proposal');
    assert.equal(w.rows().length, 0);
  },
);

test(
  'only three proposals wait at once, and a pending wording is not stacked',
  { timeout: 60000 },
  async () => {
    const w = await world();
    const proposals = w.runtime.memoryProposals;
    const source = { chatId: w.chat.id, entryId: 1 };
    const add = (text: string) =>
      proposals.addFromDream(w.bot.id, 'owner', {
        text,
        category: 'other',
        quote: 'q',
        source,
      });
    assert.equal(add('One').added, true);
    assert.deepEqual(add(' one '), { added: false, reason: 'pending' });
    assert.equal(add('Two').added, true);
    assert.equal(add('Three').added, true);
    assert.deepEqual(add('Four'), { added: false, reason: 'full' });
  },
);

test(
  'clearing the conversation deletes the proposals that quote it and keeps a Not true block',
  { timeout: 60000 },
  async () => {
    const w = await world();
    const proposals = w.runtime.memoryProposals;
    const source = { chatId: w.chat.id, entryId: 1 };
    const fact = (text: string) => ({ text, category: 'other', quote: 'q', source });
    proposals.addFromDream(w.bot.id, 'owner', fact('Waits'));
    proposals.addFromDream(w.bot.id, 'owner', fact('Blocked'));
    const [, blocked] = w.rows('pending');
    proposals.decide(w.bot.id, 'owner', { id: String(blocked!.id) }, false, {
      human: true,
      chatId: w.chat.id,
    });
    w.runtime.store.setThread(w.chat.id, w.bot.id, 'desk', 'account:owner');
    await w.send('Something to clear.');
    await w.runtime.clearConversation({
      botId: w.bot.id,
      operationId: randomUUID(),
    });
    assert.deepEqual(
      w.rows().map((row) => row.status),
      ['rejected'],
      'the waiting proposal went with the conversation and the block stayed',
    );
    assert.deepEqual(proposals.addFromDream(w.bot.id, 'owner', fact('Blocked')), {
      added: false,
      reason: 'blocked',
    });
  },
);

test(
  'only the person’s own message in their private chat decides',
  { timeout: 60000 },
  async () => {
    const w = await world();
    const proposals = w.runtime.memoryProposals;
    const added = proposals.addFromDream(w.bot.id, 'owner', {
      text: 'Likes tea',
      category: 'food',
      quote: 'q',
      source: { chatId: w.chat.id, entryId: 1 },
    });
    assert.ok(added.added);
    const decide = (
      over: Partial<Parameters<typeof proposals.decide>[4]>,
      account = 'owner',
      bot = w.bot.id,
    ) =>
      proposals.decide(bot, account, { id: added.id }, true, {
        human: true,
        chatId: w.chat.id,
        ...over,
      });
    assert.throws(() => decide({ human: false }), /own message/);
    assert.throws(() => decide({}, 'account:someone-else'), /not used|not this bot/);
    assert.throws(() => decide({}, 'owner', 'another-bot'), /not this bot/);
    assert.throws(
      () =>
        decide({
          assertCurrent: () => {
            throw new Error('stopped');
          },
        }),
      /stopped/,
    );
    assert.equal(w.rows('pending').length, 1, 'every refusal left the proposal waiting');
    assert.equal(w.runtime.aboutYou.view('owner').entries.length, 0);
    assert.equal(decide({}).status, 'accepted');
    assert.equal(decide({}).status, 'accepted', 'a repeated answer changes nothing');
    assert.equal(w.runtime.aboutYou.view('owner').entries.length, 1);
  },
);

test('deleting the bot deletes its proposals', { timeout: 60000 }, async () => {
  const w = await world();
  w.runtime.memoryProposals.addFromDream(w.bot.id, 'owner', {
    text: 'Likes tea',
    category: 'food',
    quote: 'q',
    source: { chatId: w.chat.id, entryId: 1 },
  });
  assert.equal(w.rows().length, 1);
  await w.runtime.deleteBot({ botId: w.bot.id, confirmName: w.bot.name, account: 'owner' });
  assert.equal(w.rows().length, 0);
});

test(
  'a straight quote matches the person’s curly one, and a cited source with no words of theirs matches nothing',
  { timeout: 60000 },
  async () => {
    const w = await world();
    const check = (said: string | undefined, quote: string) =>
      w.runtime.dream.validate(
        JSON.stringify({
          notes: [],
          reason: 'Scripted.',
          facts: [{ text: 'Does the school run', category: 'family', quote, sources: [0] }],
        }),
        [{ chatId: w.chat.id, entryId: 1, timestamp: null, body: 'x', ...(said ? { said } : {}) }],
        w.bot.id,
        w.chat.id,
      );
    assert.ok(check('I’m the one doing the school run.', "I'm the one doing the school run."));
    assert.throws(() => check(undefined, 'the school run'), /own words/);
    assert.throws(() => check('Something else.', 'the school run'), /own words/);
  },
);
