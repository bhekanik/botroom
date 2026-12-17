import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { calculateCost } from '@earendil-works/pi-ai';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { JUDGE_BATCH } from '../../server/doctor/doctor-judge.ts';
import { untimed } from '../fixtures/untimed.ts';
import { viaV1 } from '../support/surface-client.ts';
import { parseDoctor, parseDoctorCase } from '../../contracts/generated/client.generated.mjs';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { AssistantMessage, Usage } from '@earendil-works/pi-ai';
import type { Access } from '../../server/access/index.ts';

import type { DoctorCaseRow } from '../../server/doctor/index.ts';
import type { BotRow, RunRow } from '../../server/store/index.ts';
import type { NoteView } from '../../server/memory/index.ts';
import type { RuntimeOptions } from '../../server/runtime/compose.ts';
import type { Step } from '../support/delegation-fixture.ts';

type Choice = NonNullable<RuntimeOptions['modelChoices']>[number];
const ASTRA: Choice = {
  provider: 'openai',
  id: 'gpt-6-astra',
  name: 'GPT-6 Astra',
  input: ['text', 'image'],
};
const SOL: Choice = {
  provider: 'openai',
  id: 'gpt-6-sol',
  name: 'GPT-6 Sol',
  input: ['text', 'image'],
};
const PLAN = 'The model gpt-6-astra is not included in your plan.';
const HOUR = 3600_000;

type ModelCall = { provider: string; id: string; input: string; step: number; system: string };
type Script = { current: (call: ModelCall) => Step | undefined };
function scripted(calls: ModelCall[], script: Script) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context, options = {}) => {
    context = { ...context, messages: untimed(context.messages) };
    const stream = createAssistantMessageEventStream();
    const usage: Usage = {
      input: 10,
      output: 5,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 15,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    };
    const base = {
      role: 'assistant' as const,
      api: model.api,
      provider: model.provider,
      model: model.id,
      timestamp: Date.now(),
    };
    const last = context.messages.findLastIndex((x) => x.role === 'user');
    const raw = context.messages[last]?.content;
    const input =
      typeof raw === 'string'
        ? raw
        : (raw || [])
            .filter((c) => c.type === 'text')
            .map((c) => c.text)
            .join('\n');
    const step = context.messages.slice(last + 1).filter((x) => x.role === 'toolResult').length;
    const call: ModelCall = {
      provider: model.provider,
      id: model.id,
      input,
      step,
      system: context.systemPrompt || '',
    };
    calls.push(call);
    const plan = script.current(call) ?? { text: 'Done.' };
    calculateCost(model, usage);
    queueMicrotask(() => {
      stream.push({ type: 'start', partial: { ...base, content: [], stopReason: 'stop', usage } });
      if (plan.hang) {
        const aborted = () => {
          const message: AssistantMessage = { ...base, content: [], stopReason: 'aborted', usage };
          stream.push({ type: 'error', reason: 'aborted', error: message });
          stream.end(message);
        };
        if (options.signal?.aborted) aborted();
        else options.signal?.addEventListener('abort', aborted, { once: true });
        return;
      }
      if (plan.error) {
        const message: AssistantMessage = {
          ...base,
          content: [],
          stopReason: 'error',
          errorMessage: plan.error,
          usage,
        };
        stream.push({ type: 'error', reason: 'error', error: message });
        stream.end(message);
        return;
      }
      const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
        ...base,
        usage,
        content: plan.tool
          ? [{ type: 'toolCall', id: randomUUID(), name: plan.tool[0], arguments: plan.tool[1] }]
          : [{ type: 'text', text: plan.text! }],
        stopReason: plan.tool ? 'toolUse' : 'stop',
      };
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
    });
    return stream;
  };
  return m;
}

async function household(t: TestContext) {
  const calls: ModelCall[] = [],
    script: Script = { current: () => undefined },
    clock = { t: Date.now() };
  const dir = await mkdtemp(join(tmpdir(), 'botroom-doctor-'));
  const original = { log: console.log, error: console.error, warn: console.warn };
  for (const name of ['log', 'error', 'warn'] as const) console[name] = () => {};
  const open = () =>
    createRuntime(dir, {
      models: scripted(calls, script),
      modelChoices: [ASTRA, SOL],
      keySecret: 'test-secret-that-is-long-enough-1234',
      doctor: {
        now: () => clock.t,
        tickMs: 3_600_000,
        scanMs: 3_600_000,
        nightly: { tickMs: 3_600_000 },
      },
    });
  const h = { dir, calls, script, clock, runtime: await open() };
  const access = fake<Access>({
    identity: async (headers) => ({
      accountId: (headers as Record<string, string>)['x-test-account']!,
      context: 'ctx',
      owner: (headers as Record<string, string>)['x-test-account'] === 'owner',
    }),
  });
  const server = createHttpServer(h.runtime, { access, publicOrigin: 'http://127.0.0.1' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    Object.assign(console, original);
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await h.runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const as = (who: string) => ({
    post: async (path: string, body: unknown) => {
      const res = await viaV1(url, path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-account': who },
        body: JSON.stringify(body),
      });
      const answer = await res.json();
      return { status: res.status, body: answer.data ?? answer };
    },
    get: async (path: string) => {
      const answer = await (await viaV1(url, path, { headers: { 'x-test-account': who } })).json();
      return answer.data ?? answer;
    },
  });
  Object.assign(h, {
    url,
    owner: as('owner'),
    partner: as('b-account'),
    as,
    send: async (account: string, chatId: string, text: string) =>
      (
        await h.runtime.submit(chatId, text, randomUUID(), null, {
          source: 'owner',
          words: 'person',
          account,
        })
      ).wait(ctx),
    async reopen() {
      await h.runtime.close();
      h.runtime = await open();
    },
  });
  return h as typeof h & {
    url: string;
    owner: ReturnType<typeof as>;
    partner: ReturnType<typeof as>;
    as: typeof as;
    send: (account: string, chatId: string, text: string) => Promise<unknown>;
    reopen(): Promise<void>;
    down: boolean;
    raw: Step | null;
    decide: (failure: Failure) => { decision: string; reason: string };
  };
}
type Failure = {
  ref: string;
  message: string;
  ageDays: number;
  canRerun: boolean;
  failure: string;
};
type Household = Awaited<ReturnType<typeof household>>;
const until = async (check: () => unknown, ms = 4000) => {
  for (let i = 0; i < ms / 20 && !(await check()); i++)
    await new Promise((resolve) => setTimeout(resolve, 20));
  return check();
};
const db = (h: Household) => h.runtime.store.db;
const settled = (h: Household, chatId: string) => until(() => !h.runtime.store.run(chatId));
const casesOf = (h: Household) =>
  db(h).prepare('SELECT * FROM doctor_cases ORDER BY created, rowid').all() as DoctorCaseRow[];
const eventsOf = (h: Household, caseId: string) =>
  (
    db(h)
      .prepare('SELECT type, detail FROM doctor_events WHERE caseId=? ORDER BY id')
      .all(caseId) as { type: string; detail: string }[]
  ).map((row) => ({ type: row.type, ...JSON.parse(row.detail) }));
const nightlyEvents = (h: Household) =>
  (
    db(h).prepare("SELECT detail FROM doctor_events WHERE type='nightly' ORDER BY id").all() as {
      detail: string;
    }[]
  ).map((row) => JSON.parse(row.detail));
const written = (h: Household) => ({
  cases: (db(h).prepare('SELECT COUNT(*) AS n FROM doctor_cases').get() as { n: number }).n,
  events: (db(h).prepare('SELECT COUNT(*) AS n FROM doctor_events').get() as { n: number }).n,
  activity: (db(h).prepare('SELECT COUNT(*) AS n FROM activity').get() as { n: number }).n,
  audit: (db(h).prepare('SELECT COUNT(*) AS n FROM preference_audit').get() as { n: number }).n,
});
const at = (h: Household, utc: string) => {
  h.clock.t = Date.parse(utc);
};
const doctor = (h: Household) => h.runtime.doctor;
const nightly = (h: Household) => h.runtime.doctor.nightly!;
const judge = (h: Household) => h.runtime.doctor.judge!;
const B = 'account:b-account';
const LONDON = 'Europe/London';
const DAY = 24 * HOUR;

const isJudge = (call: ModelCall) => /^Judge old failed/.test(call.system);
const judgeCalls = (h: Household) => h.calls.filter(isJudge);
const failuresOf = (call: ModelCall) => JSON.parse(call.input).failures;
function answering(h: Household) {
  h.down = true;
  h.raw = null;
  h.script.current = (call) => {
    if (!isJudge(call)) return call.id === 'gpt-6-astra' && h.down ? { error: PLAN } : undefined;
    if (h.raw !== null) return h.raw;
    return {
      text: JSON.stringify({
        judgements: failuresOf(call).map((f: Failure) => ({ ref: f.ref, ...h.decide(f) })),
      }),
    };
  };
}
const noMemory = (h: Household, botId?: string) =>
  h.runtime.knowledge
    .records()
    .filter(
      (n) =>
        n.status === 'active' &&
        n.legacyKey !== undefined &&
        (botId === undefined || n.botId === botId),
    )
    .map((n) => ({ key: n.legacyKey!, value: n.body }));
const judgements = (h: Household) =>
  db(h).prepare('SELECT * FROM doctor_judgements ORDER BY at, rowid').all();
const writes = (h: Household) => ({
  ...written(h),
  judgements: judgements(h).length,
  notes: noMemory(h).length,
  runs: (db(h).prepare('SELECT COUNT(*) AS n FROM runs').get() as { n: number }).n,
});
const quiet = (h: Household) => ({ ...writes(h), activity: 0 });
const caseFor = (h: Household, chatId: string) => casesOf(h).find((row) => row.chatId === chatId);

async function oldFailure(
  h: Household,
  {
    ageHours,
    text = 'plan my week',
    bot = null,
    account = 'owner',
    title = '',
  }: {
    ageHours?: number;
    text?: string;
    bot?: BotRow | null;
    account?: string;
    title?: string;
  } = {},
) {
  bot ??= h.runtime.createBot(
    { name: `Bot${randomUUID().slice(0, 4)}`, provider: 'openai', model: 'gpt-6-astra' },
    account,
  );
  const chat = await h.runtime.createChat(bot.id, title, null, account);
  if (doctor(h).enabled())
    doctor(h).set('owner', false, { expectedRevision: doctor(h).revision() });
  const was = h.down;
  h.down = true;
  await h.send(account, chat.id, text);
  await settled(h, chat.id);
  h.down = was;
  db(h)
    .prepare('UPDATE runs SET created=? WHERE chatId=?')
    .run(h.clock.t - ageHours! * HOUR, chat.id);
  doctor(h).set('owner', true, { expectedRevision: doctor(h).revision() });
  return { bot, chat };
}

test('demo: three 4-day-old failures are judged rerun, done and unfinished in one call; each shows on the page; a second night does nothing', async (t) => {
  const h = await household(t);
  answering(h);
  h.runtime.store.setTimezone(LONDON);
  const { bot, chat: a } = await oldFailure(h, {
    ageHours: 96,
    text: 'summarise the quarterly report',
    title: 'Report',
  });
  const { chat: b } = await oldFailure(h, {
    ageHours: 96,
    text: 'book the venue for Friday',
    bot,
    title: 'Venue',
  });
  const { chat: c } = await oldFailure(h, {
    ageHours: 96,
    text: 'draft the offsite agenda',
    bot,
    title: 'Agenda',
  });
  h.decide = (f) =>
    f.message.startsWith('summarise')
      ? { decision: 'rerun', reason: 'Still wanted and nothing ran.' }
      : f.message.startsWith('book')
        ? { decision: 'done', reason: 'Booked in a later chat.' }
        : { decision: 'unfinished', reason: 'The agenda is still owed.' };
  assert.equal(casesOf(h).length, 0);
  const result = await nightly(h).sweep();
  assert.deepEqual(result, { checked: 0, found: 0, retried: 0, judged: 3 });
  assert.equal(judgeCalls(h).length, 1);
  const input = failuresOf(judgeCalls(h)[0]!);
  assert.equal(input.length, 3);
  for (const failure of input)
    assert.deepEqual(Object.keys(failure).sort(), [
      'ageDays',
      'canRerun',
      'failedAt',
      'failure',
      'laterChats',
      'message',
      'ref',
    ]);
  assert.deepEqual(
    input.map((f: Failure) => f.message),
    ['summarise the quarterly report', 'book the venue for Friday', 'draft the offsite agenda'],
  );
  assert.ok(
    input.every(
      (f: Failure) =>
        f.ageDays === 4 &&
        f.canRerun &&
        f.failure === 'This model isn’t included in your OpenAI plan',
    ),
  );
  assert.equal(
    JSON.stringify(judgeCalls(h)[0]!.input).includes(JSON.stringify(a.id)),
    false,
    'no chat id leaves',
  );
  const rerun = caseFor(h, a.id)!,
    done = caseFor(h, b.id)!,
    unfinished = caseFor(h, c.id)!;
  assert.deepEqual([rerun.status, rerun.attempts], ['waiting', 0]);
  assert.deepEqual(
    eventsOf(h, rerun.id).map(({ type, by }) => [type, by]),
    [
      ['found', 'judge'],
      ['scheduled', undefined],
      ['judged', 'judge'],
    ],
  );
  assert.deepEqual(
    [done.status, done.reason, unfinished.status, unfinished.reason],
    ['superseded', 'judged_done', 'superseded', 'judged_unfinished'],
  );
  assert.deepEqual(
    eventsOf(h, done.id).map((e) => e.type),
    ['found', 'superseded', 'judged'],
  );
  const memories = noMemory(h);
  assert.equal(memories.length, 1);
  assert.match(memories[0]!.key, /^doctor-unfinished-[0-9a-f]{16}$/);
  assert.match(
    memories[0]!.value,
    /^Unfinished from \d{4}-\d{2}-\d{2}: The agenda is still owed\.$/,
  );
  const [note] = h.runtime.knowledge.search(bot.id) as [NoteView];
  assert.deepEqual(
    [note.sources.length, note.sources[0]!.chatId, note.scope],
    [1, c.id, 'private'],
  );
  assert.ok(note.sources[0]!.entryId, "traceable to the failed turn's entry");
  const page = parseDoctor(await h.owner.get('/api/v1/doctor'));
  assert.equal(page.nightly!.last!.judged, 3);
  assert.deepEqual(
    page.cases.map((x) => [x.chat!.title, x.judgement!.decision, x.judgement!.reason]).sort(),
    [
      ['Agenda', 'unfinished', 'The agenda is still owed.'],
      ['Report', 'rerun', 'Still wanted and nothing ran.'],
      ['Venue', 'done', 'Booked in a later chat.'],
    ],
  );
  assert.equal((await h.owner.get('/api/v1/doctor?status=judged')).cases.length, 3);
  assert.equal((await h.owner.get('/api/v1/doctor?status=healed')).cases.length, 0);
  const detail = parseDoctorCase(
    await h.owner.get(`/api/v1/doctor/case?id=${doctor(h).refOf(done.id)}`),
  );
  assert.equal(detail.events.find((e) => e.type === 'judged')!.said, 'Booked in a later chat.');
  const items = (await h.runtime.attention.snapshot('owner', null)).items.map(
    (item) => item.chatId,
  );
  assert.deepEqual(
    [items.includes(a.id), items.includes(b.id), items.includes(c.id)],
    [true, false, false],
  );
  h.down = false;
  h.clock.t += 7 * HOUR;
  await doctor(h).tick();
  await settled(h, a.id);
  assert.ok(await until(() => caseFor(h, a.id)!.status === 'healed'));
  const before = writes(h);
  assert.deepEqual(await nightly(h).sweep(), { checked: 0, found: 0, retried: 0 });
  assert.equal(judgeCalls(h).length, 1);
  assert.deepEqual(writes(h), before);
  assert.deepEqual(nightlyEvents(h), [{ checked: 0, found: 0, retried: 0, judged: 3 }]);
});

test('invalid, refused or unavailable output changes nothing, and the next night calls again', async (t) => {
  const h = await household(t);
  answering(h);
  const { chat } = await oldFailure(h, { ageHours: 100, text: 'plan the move' });
  const ok = (ref: string) => ({ ref, decision: 'unfinished', reason: 'Still owed.' });
  const wrap = (judgements: unknown[]) => ({ text: JSON.stringify({ judgements }) });
  const ref = () => failuresOf(judgeCalls(h).at(-1)!)[0].ref;
  const before = quiet(h);
  const bad = [
    { text: 'not json' },
    { text: '{"judgements":[],"extra":1}' },
    { error: 'The provider refused.' },
    { hang: true },
  ];
  let nights = 0;
  for (const raw of bad) {
    h.raw = raw;
    nights++;
    if (raw.hang) {
      const slow = judge(h);
      slow.timeoutMs = 30;
    }
    assert.deepEqual(
      await judge(h).run(),
      { judged: 0, rerun: 0, done: 0, unfinished: 0 },
      JSON.stringify(raw),
    );
    assert.deepEqual(quiet(h), before, 'nothing changes');
    assert.equal(judgeCalls(h).length, nights, 'and tomorrow it asks again');
  }
  judge(h).timeoutMs = 45_000;
  h.raw = { text: 'not json' };
  const r = (await judge(h).run(), ref());
  const badAnswers = [
    [{ ...ok(r), ref: 'nope' }],
    [ok(r), ok(r)],
    [{ ...ok(r), decision: 'delete' }],
    [{ ...ok(r), reason: 'x'.repeat(141) }],
    [{ ...ok(r), reason: 'password: hunter2hunter2' }],
    [{ ...ok(r), extra: true }],
  ];
  for (const list of badAnswers) {
    h.raw = wrap(list);
    await judge(h).run();
    assert.deepEqual(quiet(h), before, JSON.stringify(list));
  }
  for (const text of [
    `{"judgements":[{"ref":"${r}","decision":"done","reason":"ok","__proto__":{"decision":"rerun"}}]}`,
  ]) {
    h.raw = { text };
    await judge(h).run();
    assert.deepEqual(quiet(h), before, text);
  }
  assert.equal(caseFor(h, chat.id), undefined);
  h.raw = wrap([ok(r)]);
  assert.equal((await judge(h).run()).unfinished, 1);
  assert.equal(noMemory(h).length, 1);
});

test('rerun is not allowed for a failure the doctor already gave up on, which is judged once', async (t) => {
  const h = await household(t);
  answering(h);
  const { chat } = await oldFailure(h, { ageHours: 100 });
  const run = db(h).prepare('SELECT * FROM runs WHERE chatId=?').get(chat.id) as RunRow;
  db(h)
    .prepare(
      "INSERT INTO doctor_cases VALUES (?,?,?,'gave_up','not_entitled',3,NULL,?,'exhausted',?,?,'openai')",
    )
    .run(run.id, chat.id, 'owner', run.id, run.created, run.created);
  h.decide = () => ({ decision: 'rerun', reason: 'Try again.' });
  const before = quiet(h);
  await judge(h).run();
  assert.equal(judgeCalls(h).length, 1);
  assert.equal(failuresOf(judgeCalls(h)[0]!)[0].canRerun, false);
  assert.deepEqual(quiet(h), before, 'rerun on a spent case is invalid, so nothing changed');
  h.decide = () => ({ decision: 'done', reason: 'Finished elsewhere.' });
  assert.equal((await judge(h).run()).done, 1);
  const row = caseFor(h, chat.id)!;
  assert.deepEqual([row.status, row.reason, row.attempts], ['superseded', 'judged_done', 3]);
  assert.deepEqual(
    eventsOf(h, row.id).map((e) => e.type),
    ['superseded', 'judged'],
  );
  await judge(h).run();
  assert.equal(judgeCalls(h).length, 2, 'judged once: no third call');
});

test('the switch off means no judging and later judges what is still eligible; the switch turned off, or a person answering, while the model is thinking applies nothing', async (t) => {
  const h = await household(t);
  answering(h);
  await oldFailure(h, { ageHours: 100 });
  h.decide = () => ({ decision: 'done', reason: 'Finished elsewhere.' });
  doctor(h).set('owner', false, { expectedRevision: doctor(h).revision() });
  const before = writes(h);
  assert.equal((await nightly(h).sweep()).judged, undefined);
  assert.deepEqual(await judge(h).run(), { judged: 0, rerun: 0, done: 0, unfinished: 0 });
  assert.equal(judgeCalls(h).length, 0);
  assert.deepEqual(writes(h), before);
  doctor(h).set('owner', true, { expectedRevision: doctor(h).revision() });
  assert.equal((await judge(h).run()).done, 1);

  const off = await oldFailure(h, { ageHours: 100 });
  h.decide = () => {
    doctor(h).set('owner', false, { expectedRevision: doctor(h).revision() });
    return { decision: 'done', reason: 'Finished elsewhere.' };
  };
  assert.deepEqual(await judge(h).run(), { judged: 0, rerun: 0, done: 0, unfinished: 0 });
  assert.equal(caseFor(h, off.chat.id), undefined);
  doctor(h).set('owner', true, { expectedRevision: doctor(h).revision() });

  const answered = await oldFailure(h, { ageHours: 100 });
  h.decide = () => {
    db(h)
      .prepare(
        "INSERT INTO runs(id, chatId, requestId, rootRunId, deadline, status, created) VALUES ('newer', ?, 'newer', 'newer', 0, 'completed', ?)",
      )
      .run(answered.chat.id, h.clock.t);
    return { decision: 'done', reason: 'x' };
  };
  await judge(h).run();
  assert.equal(caseFor(h, answered.chat.id), undefined);
  assert.equal(
    judgements(h).length,
    2,
    'the first, and the one skipped while the switch was off: none for the chat that was answered',
  );
});

test("another account's chat: its note lands in its own bot, the owner page hides the reason, and nobody else sees the doctor", async (t) => {
  const h = await household(t);
  answering(h);
  const { bot, chat } = await oldFailure(h, {
    ageHours: 100,
    text: 'tell Sam about the surprise',
    account: B,
    title: 'Surprise for Sam',
  });
  const mine = await oldFailure(h, { ageHours: 100, text: 'my own task', title: 'Mine' });
  h.decide = (f) => ({
    decision: 'unfinished',
    reason: f.message.startsWith('tell Sam')
      ? 'The surprise for Sam is still owed.'
      : 'Mine is owed.',
  });
  assert.equal((await judge(h).run()).unfinished, 2);
  assert.equal(judgeCalls(h).length, 2, 'one call per bot');
  assert.deepEqual(
    failuresOf(judgeCalls(h).find((c) => c.input.includes('Sam'))!).map((f: Failure) => f.message),
    ['tell Sam about the surprise'],
    "never mixed with another bot's chats",
  );
  assert.equal(noMemory(h, bot.id).length, 1, "in B's own bot");
  assert.equal(noMemory(h, mine.bot.id).length, 1);
  assert.equal(h.runtime.privacy.botOwner(bot.id), B);
  const page = parseDoctor(await h.owner.get('/api/v1/doctor'));
  const theirs = page.cases.find((c) => c.private)!;
  assert.deepEqual(
    [theirs.private, theirs.chat, theirs.judgement],
    [true, null, { decision: 'unfinished', reason: null, withheld: true }],
  );
  const raw = JSON.stringify(page);
  for (const secret of ['tell Sam', 'surprise', 'Surprise for Sam', chat.id])
    assert.equal(raw.toLowerCase().includes(secret.toLowerCase()), false, secret);
  const detail = parseDoctorCase(await h.owner.get(`/api/v1/doctor/case?id=${theirs.id}`));
  const judged = detail.events.find((e) => e.type === 'judged')!;
  assert.deepEqual([judged.said, judged.saidWithheld], [null, true]);
  assert.equal(JSON.stringify(detail).toLowerCase().includes('sam'), false);
  assert.equal(page.cases.find((c) => !c.private)!.judgement!.reason, 'Mine is owed.');
  assert.equal(
    (await fetch(`${h.url}/api/v1/doctor`, { headers: { 'x-test-account': B } })).status,
    404,
  );
  assert.doesNotMatch(JSON.stringify(await h.partner.get('/api/state')), /judge|judged/i);
});

test("a chat of the bot owner's that someone else sent from is not judged, and neither is a resolved one", async (t) => {
  const h = await household(t);
  answering(h);
  const { bot } = await oldFailure(h, { ageHours: 100, text: 'a' });
  h.runtime.privacy.share({
    subject: 'bot',
    id: bot.id,
    person: B,
    shared: true,
    actor: 'owner',
    actionId: 'share-judge',
  });
  const theirs = await oldFailure(h, { ageHours: 100, text: 'from b', bot, account: B });
  const finished = await oldFailure(h, { ageHours: 100, text: 'resolved', bot });
  h.runtime.conversationLife.change({
    chatId: finished.chat.id,
    expectedRevision: h.runtime.conversationLife.metadata(finished.chat.id).revision,
    action: 'resolve',
    actionId: randomUUID(),
  });
  h.decide = () => ({ decision: 'done', reason: 'ok' });
  await judge(h).run();
  const messages = failuresOf(judgeCalls(h)[0]!).map((f: Failure) => f.message);
  assert.deepEqual(messages, ['a'], "B's chat on a shared bot is B's, not the owner's: left alone");
  for (const { chat } of [theirs, finished]) assert.equal(caseFor(h, chat.id), undefined);
  assert.equal(judgements(h).length, 1);
});

test('a message that looks like a credential is never sent to the model and is not judged; the message is bounded at 600 characters and later chats are named by title and date only', async (t) => {
  const h = await household(t);
  answering(h);
  const secret = await oldFailure(h, {
    ageHours: 100,
    text: 'use password: hunter2hunter2 to log in',
  });
  const { bot } = await oldFailure(h, { ageHours: 100, text: `start ${'y'.repeat(900)}` });
  const later = await h.runtime.createChat(bot.id, 'Venue sorted', null, 'owner');
  db(h)
    .prepare('UPDATE chats SET created=? WHERE id=?')
    .run(new Date(h.clock.t - 2 * DAY).toISOString(), later.id);
  h.decide = () => ({ decision: 'done', reason: 'ok' });
  await judge(h).run();
  assert.equal(judgeCalls(h).length, 1, 'one call, for the bot with something to judge');
  assert.equal(caseFor(h, secret.chat.id), undefined);
  const [failure] = failuresOf(judgeCalls(h)[0]!);
  assert.equal(failure.message.length, 600);
  assert.deepEqual(failure.laterChats, [
    { title: 'Venue sorted', started: new Date(h.clock.t - 2 * DAY).toISOString().slice(0, 10) },
  ]);
});

test('one call per bot per night: a restart that sweeps the same night again never calls the model a second time for that bot', async (t) => {
  const h = await household(t);
  answering(h);
  const { bot } = await oldFailure(h, { ageHours: 100, text: 'task 0' });
  for (let i = 1; i < JUDGE_BATCH + 2; i++)
    await oldFailure(h, { ageHours: 100 + i, text: `task ${i}`, bot });
  h.decide = () => ({ decision: 'unfinished', reason: 'Still owed.' });
  const first = await judge(h).run({ night: '2026-11-06' });
  assert.equal(first.judged, JUDGE_BATCH);
  assert.equal(judgeCalls(h).length, 1);
  await h.reopen();
  const before = writes(h);
  assert.deepEqual(await judge(h).run({ night: '2026-11-06' }), {
    judged: 0,
    rerun: 0,
    done: 0,
    unfinished: 0,
  });
  assert.equal(judgeCalls(h).length, 1);
  assert.deepEqual(writes(h), before);
  h.raw = { error: 'boom' };
  await judge(h).run({ night: '2026-11-07' });
  assert.equal(judgeCalls(h).length, 2);
  h.raw = null;
  await h.reopen();
  await judge(h).run({ night: '2026-11-07' });
  assert.equal(judgeCalls(h).length, 2, 'no second call on the night a call failed');
  const next = await judge(h).run({ night: '2026-11-08' });
  assert.equal(next.judged, 2);
  assert.equal(judgeCalls(h).length, 3);
});
