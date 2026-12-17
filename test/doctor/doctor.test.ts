import test, { after } from 'node:test';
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
import { LADDER, MAX_ATTEMPTS } from '../../server/doctor/doctor.ts';
import { untimed } from '../fixtures/untimed.ts';
import { viaV1 } from '../support/surface-client.ts';
import {
  parseDoctor,
  parseDoctorCase,
  parseDoctorRan,
  parseDoctorSettingsSaved,
  parseDoctorSkipped,
} from '../../contracts/generated/client.generated.mjs';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { AssistantMessage, Usage } from '@earendil-works/pi-ai';
import type { Access } from '../../server/access/index.ts';

import type { Doctor, DoctorCaseRow } from '../../server/doctor/index.ts';
import type { RuntimeOptions } from '../../server/runtime/compose.ts';
import type { BotRow } from '../../server/store/index.ts';
import type { PiEntryData } from '../../server/conversation/record/pi-entry.ts';
import type { Step } from '../support/delegation-fixture.ts';

function parsedDoctor<B>(path: string, body: B): B {
  path = path.replace('/api/v1/', '/api/');
  if (path === '/api/doctor/run') return parseDoctorRan(body) as B;
  if (path === '/api/doctor/settings') return parseDoctorSettingsSaved(body) as B;
  if (path.includes('/doctor/skip')) return parseDoctorSkipped(body) as B;
  if (path.startsWith('/api/doctor/case?')) return parseDoctorCase(body) as B;
  if (path === '/api/doctor' || path.startsWith('/api/doctor?')) return parseDoctor(body) as B;
  return body;
}

const B = 'account:b-account';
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
const QUOTA =
  'The ChatGPT user has reached their Subscription Sharing usage limit. Try again later.';
const PLAN = 'The model gpt-6-astra is not included in your plan.';
const OUTAGE = '529 Provider at capacity';
const REFUSAL = 'Blocked by the provider content policy.';
const MIN = 60_000;

type ModelCall = { provider: string; id: string; input: string; step: number };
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
    const call: ModelCall = { provider: model.provider, id: model.id, input, step };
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

async function build(beforeAdmission?: RuntimeOptions['beforeAdmission']) {
  const calls: ModelCall[] = [],
    script: Script = { current: () => undefined },
    clock = { t: Date.now() };
  const dir = await mkdtemp(join(tmpdir(), 'botroom-doctor-'));
  const original = { log: console.log, error: console.error, warn: console.warn };
  for (const name of ['log', 'error', 'warn'] as const) console[name] = () => {};
  const open = () =>
    createRuntime(dir, {
      beforeAdmission,
      models: scripted(calls, script),
      modelChoices: [ASTRA, SOL],
      keySecret: 'test-secret-that-is-long-enough-1234',
      doctor: { now: () => clock.t, tickMs: 3_600_000, scanMs: 3_600_000 },
    });
  const h: {
    dir: string;
    calls: ModelCall[];
    script: Script;
    clock: { t: number };
    runtime: Awaited<ReturnType<typeof open>>;
    close?: () => Promise<void>;
  } = { dir, calls, script, clock, runtime: await open() };
  const retryTurn = h.runtime.doctor.retryTurn,
    bots: Record<string, BotRow> = {};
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
  h.close = async () => {
    Object.assign(console, original);
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await h.runtime.close();
    await rm(dir, { recursive: true, force: true });
  };
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const as = (who: string) => ({
    post: async (path: string, body: unknown) => {
      const res = await viaV1(url, path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-test-account': who },
        body: JSON.stringify(body),
      });
      const answer = await res.json();
      return {
        status: res.status,
        body: res.ok ? parsedDoctor(path, answer.data ?? answer) : (answer.data ?? answer),
      };
    },
    get: async (path: string) => {
      const answer = await (await viaV1(url, path, { headers: { 'x-test-account': who } })).json();
      return answer.error ? answer : parsedDoctor(path, answer.data ?? answer);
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
    bot(account: string) {
      return (bots[account] ??= h.runtime.createBot(
        { name: `Bot${randomUUID().slice(0, 4)}`, provider: 'openai', model: 'gpt-6-astra' },
        account,
      ));
    },
    reset() {
      h.script.current = () => undefined;
      h.calls.length = 0;
      h.clock.t = Date.now();
      Object.assign(h.runtime.doctor, { retryTurn });
      delete (h.runtime.doctor as Partial<Doctor>).settle;
      h.runtime.store.db
        .prepare(
          "UPDATE doctor_cases SET status='superseded', nextAt=NULL WHERE status IN ('waiting','retrying')",
        )
        .run();
    },
  });
  return h as typeof h & {
    close: () => Promise<void>;
    url: string;
    owner: ReturnType<typeof as>;
    partner: ReturnType<typeof as>;
    as: typeof as;
    send: (account: string, chatId: string, text: string) => Promise<unknown>;
    reopen(): Promise<void>;
    bot(account: string): BotRow;
    reset(): void;
  };
}
type Household = Awaited<ReturnType<typeof build>>;
async function household(t: TestContext, beforeAdmission?: RuntimeOptions['beforeAdmission']) {
  const h = await build(beforeAdmission);
  t.after(h.close);
  return h;
}
let sharedHousehold: ReturnType<typeof build> | null = null;
after(async () => {
  if (sharedHousehold) await (await sharedHousehold).close();
});
async function shared() {
  sharedHousehold ??= build();
  const h = await sharedHousehold;
  h.reset();
  return h;
}
const until = async (check: () => unknown, ms = 4000) => {
  for (let i = 0; i < ms / 20 && !(await check()); i++)
    await new Promise((resolve) => setTimeout(resolve, 20));
  return check();
};
const runsOf = (h: Household, chatId: string) =>
  h.runtime.store.db
    .prepare('SELECT id, requestId, status FROM runs WHERE chatId=? ORDER BY created, rowid')
    .all(chatId) as { id: string; requestId: string; status: string }[];
const settled = (h: Household, chatId: string) => until(() => !h.runtime.store.run(chatId));
const casesOf = (h: Household, chatId: string) =>
  h.runtime.store.db
    .prepare('SELECT * FROM doctor_cases WHERE chatId=? ORDER BY created, rowid')
    .all(chatId) as DoctorCaseRow[];
const caseOf = (h: Household, chatId: string) => casesOf(h, chatId).at(-1);
const doctorOf = async (h: Household, chatId: string, who = h.owner) =>
  (await who.get(`/api/state?chat=${chatId}`)).chats.find((c: { id: string }) => c.id === chatId)
    .doctor;
const eventsOf = (h: Household, caseId: string) =>
  (
    h.runtime.store.db
      .prepare('SELECT type, detail FROM doctor_events WHERE caseId=? ORDER BY id')
      .all(caseId) as { type: string; detail: string }[]
  ).map((row) => ({ type: row.type, ...JSON.parse(row.detail) }));
const typesOf = (h: Household, caseId: string) => eventsOf(h, caseId).map((event) => event.type);
const inputsOf = async (h: Household, chatId: string) =>
  (await h.runtime.monitor(chatId)).entries.filter((e) => e.kind === 'botroom.input');
async function failedChat(
  h: Household,
  {
    text = 'plan my week',
    error = PLAN,
    account = 'owner',
    title = '',
  }: { text?: string; error?: string; account?: string; title?: string } = {},
) {
  const bot = h.bot(account);
  const chat = await h.runtime.createChat(bot.id, title, null, account);
  h.clock.t = Math.min(h.clock.t, Date.now());
  h.script.current = (call) => (call.id === 'gpt-6-astra' ? { error } : undefined);
  await h.send(account, chat.id, text);
  await settled(h, chat.id);
  return { bot, chat };
}
const due = async (h: Household, chatId: string) => {
  h.clock.t += 7 * 3600_000;
  await h.runtime.doctor.tick();
  await settled(h, chatId);
};

test('a model the plan doesn’t include, on a fresh direct chat, is retried by itself, and the reply arrives', async (t) => {
  const h = await shared();
  const { chat } = await failedChat(h);
  assert.ok(await until(() => caseOf(h, chat.id)), 'a model the plan doesn’t include qualifies');
  const waiting = caseOf(h, chat.id)!;
  assert.deepEqual(
    [waiting.status, waiting.kind, waiting.attempts, waiting.account],
    ['waiting', 'not_entitled', 0, 'owner'],
  );
  assert.equal(
    waiting.nextAt,
    h.clock.t + LADDER.slow[0]!,
    'a model the plan doesn’t include waits the slow ladder',
  );
  const view = await doctorOf(h, chat.id);
  assert.deepEqual(
    [view.status, view.attempts, view.maxAttempts, view.nextAt, view.reason],
    ['waiting', 0, MAX_ATTEMPTS, waiting.nextAt, null],
  );
  assert.equal(view.actionId, `doctor-${waiting.id}-1`);
  h.clock.t += 29 * MIN;
  await h.runtime.doctor.tick();
  assert.equal(runsOf(h, chat.id).length, 1);
  h.script.current = () => undefined;
  h.clock.t += 2 * MIN;
  await h.runtime.doctor.tick();
  await settled(h, chat.id);
  assert.ok(await until(() => caseOf(h, chat.id)!.status === 'healed'));
  assert.deepEqual(
    runsOf(h, chat.id).map((r) => r.status),
    ['failed', 'completed'],
  );
  assert.equal(runsOf(h, chat.id)[1]!.requestId, `retry-doctor-${waiting.id}-1`);
  const log = await inputsOf(h, chat.id);
  assert.deepEqual(
    [
      log.length,
      (log[1]!.data as PiEntryData & { retryOf?: string }).retryOf,
      log[1]!.model![0]!.content,
    ],
    [2, runsOf(h, chat.id)[0]!.id, 'plan my week'],
    'the person’s own words, marked so the transcript shows them once',
  );
  assert.deepEqual(
    h.calls.at(-1),
    { provider: 'openai', id: 'gpt-6-astra', input: 'plan my week', step: 0 },
    'the same model, no model choice added',
  );
  assert.deepEqual(typesOf(h, waiting.id), [
    'found',
    'scheduled',
    'attempt_started',
    'run_started',
    'healed',
  ]);
  assert.deepEqual(eventsOf(h, waiting.id)[0], {
    type: 'found',
    kind: 'not_entitled',
    failure: 'This model isn’t included in your OpenAI plan',
    runId: waiting.runId,
  });
  assert.deepEqual(eventsOf(h, waiting.id)[3], {
    type: 'run_started',
    attempt: 1,
    runId: runsOf(h, chat.id)[1]!.id,
  });
  assert.equal(
    (
      h.runtime.store.db
        .prepare("SELECT COUNT(*) AS n FROM activity WHERE kind='doctor'")
        .get() as { n: number }
    ).n,
    0,
    'nothing in anyone’s activity',
  );
  assert.equal(await doctorOf(h, chat.id), null, 'nothing to say once it answered');
  assert.equal(
    (await h.owner.get(`/api/state?chat=${chat.id}`)).chats.find(
      (c: { id: string }) => c.id === chat.id,
    ).retry,
    null,
  );
});

test('the ladder: fast failures wait 1, 5 and 30 minutes, slow ones 30 minutes, 2 hours and 6 hours, then it gives up after three tries', async (t) => {
  const h = await shared();
  const { chat } = await failedChat(h, { error: OUTAGE });
  assert.ok(await until(() => caseOf(h, chat.id)));
  const id = caseOf(h, chat.id)!.id;
  const climb = async (chatId: string, minutes: number[]) => {
    for (const [index, wait] of minutes.map((n) => n * MIN).entries()) {
      const row = caseOf(h, chatId)!;
      assert.deepEqual(
        [row.status, row.attempts, row.nextAt],
        ['waiting', index, h.clock.t + wait],
      );
      h.clock.t += wait - 1;
      await h.runtime.doctor.tick();
      assert.equal(runsOf(h, chatId).length, index + 1, 'a millisecond early: nothing');
      h.clock.t += 1;
      await h.runtime.doctor.tick();
      await settled(h, chatId);
      await until(
        () => runsOf(h, chatId).length === index + 2 && caseOf(h, chatId)!.status !== 'retrying',
      );
    }
    const last = caseOf(h, chatId)!;
    assert.deepEqual([last.status, last.attempts, last.reason], ['gave_up', 3, 'exhausted']);
  };
  await climb(chat.id, [1, 5, 30]);
  assert.deepEqual(
    runsOf(h, chat.id)
      .map((r) => r.requestId.replace(/^retry-doctor-.*-(\d)$/, 'doctor-$1'))
      .slice(1),
    ['doctor-1', 'doctor-2', 'doctor-3'],
  );
  assert.equal(runsOf(h, chat.id).length, 4, 'three doctor runs and no more');
  h.clock.t += 24 * 3600_000;
  await h.runtime.doctor.tick();
  await h.runtime.doctor.scan();
  assert.equal(runsOf(h, chat.id).length, 4, 'it stays given up');
  assert.deepEqual(await doctorOf(h, chat.id), {
    status: 'gave_up',
    attempts: 3,
    maxAttempts: 3,
    nextAt: null,
    reason: 'exhausted',
    actionId: null,
  });
  assert.deepEqual(typesOf(h, id), [
    'found',
    'scheduled',
    'attempt_started',
    'run_started',
    'attempt_failed',
    'scheduled',
    'attempt_started',
    'run_started',
    'attempt_failed',
    'scheduled',
    'attempt_started',
    'run_started',
    'gave_up',
  ]);
  assert.deepEqual(eventsOf(h, id).at(-1), {
    type: 'gave_up',
    reason: 'exhausted',
    attempts: 3,
    attempt: 3,
    kind: 'outage',
    failure: 'OpenAI isn’t answering right now',
  });
  const slow = await failedChat(h, { error: PLAN });
  assert.ok(await until(() => caseOf(h, slow.chat.id)));
  await climb(slow.chat.id, [30, 120, 360]);
  h.clock.t += 24 * 3600_000;
  await h.runtime.doctor.tick();
  assert.equal(runsOf(h, slow.chat.id).length, 4, 'three doctor runs and no more');
});

test('a retry that fails on a used-up limit closes the case with the plain reason, and nothing tries again', async (t) => {
  const h = await shared();
  const { chat } = await failedChat(h, { error: PLAN });
  await until(() => caseOf(h, chat.id));
  h.script.current = (call) => (call.id === 'gpt-6-astra' ? { error: QUOTA } : undefined);
  h.clock.t += LADDER.slow[0]!;
  await h.runtime.doctor.tick();
  await settled(h, chat.id);
  await until(() => caseOf(h, chat.id)!.status === 'gave_up');
  const row = caseOf(h, chat.id)!;
  assert.deepEqual(
    [row.status, row.reason, row.attempts, row.nextAt],
    ['gave_up', 'limit', 1, null],
  );
  assert.deepEqual(eventsOf(h, row.id).at(-1), {
    type: 'gave_up',
    reason: 'limit',
    attempts: 1,
    attempt: 1,
    kind: 'quota',
    failure: 'OpenAI usage limit reached',
  });
  assert.deepEqual(await doctorOf(h, chat.id), {
    status: 'gave_up',
    attempts: 1,
    maxAttempts: MAX_ATTEMPTS,
    nextAt: null,
    reason: 'limit',
    actionId: null,
  });
  await due(h, chat.id);
  await h.runtime.doctor.scan();
  await due(h, chat.id);
  assert.equal(runsOf(h, chat.id).length, 2, 'the first failure and one doctor try, nothing after');
});

test('a retry refused before it starts on a used-up limit closes the case without another attempt', async (t) => {
  const h = await shared();
  const { chat } = await failedChat(h, { error: PLAN });
  await until(() => caseOf(h, chat.id));
  let tries = 0;
  h.runtime.doctor.retryTurn = async () => {
    tries++;
    throw new Error(QUOTA);
  };
  h.clock.t += LADDER.slow[0]!;
  await h.runtime.doctor.tick();
  const row = caseOf(h, chat.id)!;
  assert.deepEqual([row.status, row.reason, row.attempts, tries], ['gave_up', 'limit', 1, 1]);
  assert.deepEqual(eventsOf(h, row.id).at(-1), {
    type: 'gave_up',
    reason: 'limit',
    attempts: 1,
    attempt: 1,
    kind: 'quota',
    failure: 'The provider usage limit reached',
    beforeRun: true,
  });
  await due(h, chat.id);
  assert.equal(tries, 1);
});

test('failures that are not the doctor’s: a used-up limit, a refusal and an unknown error get no case and no retry', async (t) => {
  const h = await shared();
  const chats = [];
  for (const error of [QUOTA, REFUSAL, 'Something strange happened']) {
    const { chat } = await failedChat(h, { error });
    assert.equal(runsOf(h, chat.id)[0]!.status, 'failed', error);
    chats.push(chat);
    await h.runtime.doctor.discover(chat.id);
    assert.deepEqual(casesOf(h, chat.id), [], error);
    assert.equal(await doctorOf(h, chat.id), null);
    await due(h, chat.id);
    assert.equal(runsOf(h, chat.id).length, 1);
  }
  await h.runtime.doctor.scan();
  for (const chat of chats) assert.deepEqual(casesOf(h, chat.id), [], 'not even by the scan');
});

test('a failed reply can be retried after local arithmetic', async () => {
  const h = await shared();
  const bot = h.runtime.createBot({ name: 'Arithmetic', provider: 'openai', model: 'gpt-6-astra' });
  const chat = await h.runtime.createChat(bot.id, '');
  h.script.current = (call) =>
    call.id === 'gpt-6-astra'
      ? call.step === 0
        ? { tool: ['calculate', { expression: '2+2' }] }
        : { error: OUTAGE }
      : undefined;
  await h.send('owner', chat.id, 'Calculate two plus two');
  await settled(h, chat.id);
  assert.ok(await until(() => caseOf(h, chat.id)));
  assert.equal(caseOf(h, chat.id)!.status, 'waiting');
  h.script.current = () => ({ text: 'Four.' });
  await due(h, chat.id);
  assert.ok(await until(() => caseOf(h, chat.id)?.status === 'healed'));
});

test('Doctor recovers a certified page list after restart under its original admission', async (t) => {
  const h = await household(t);
  const bot = h.bot('owner');
  const chat = await h.runtime.createChat(bot.id, 'Local pages');
  const page = await h.runtime.pages.publish({
    account: 'owner',
    botId: bot.id,
    chatId: chat.id,
    title: 'Synthetic recovery evidence',
    html: '<p>Local fixture</p>',
    marked: false,
  });
  h.script.current = (call) => (call.step === 0 ? { tool: ['page_list', {}] } : { error: OUTAGE });
  await h.send('owner', chat.id, 'List my saved pages');
  await settled(h, chat.id);
  assert.ok(await until(() => caseOf(h, chat.id)));
  const failed = h.runtime.store.latestRun(chat.id)!;
  const original = h.runtime.store.db
    .prepare('SELECT * FROM run_follow_through WHERE sourceRunId=?')
    .get(failed.id);
  assert.equal(caseOf(h, chat.id)!.status, 'waiting');
  await h.reopen();
  h.script.current = (call) =>
    call.step === 0
      ? { tool: ['page_list', {}] }
      : { text: `Your saved page is Synthetic recovery evidence: ${page.link}` };
  await due(h, chat.id);
  assert.ok(await until(() => caseOf(h, chat.id)?.status === 'healed'));
  const recovered = h.runtime.store.latestRun(chat.id)!;
  assert.notEqual(recovered.id, failed.id);
  assert.equal(recovered.rootRunId, failed.rootRunId);
  assert.equal(recovered.deadline, failed.deadline);
  const inherited = h.runtime.store.db
    .prepare('SELECT * FROM run_follow_through WHERE sourceRunId=?')
    .get(recovered.id)!;
  for (const key of ['rootRunId', 'account', 'scope', 'stopEpoch'])
    assert.equal(inherited[key], original![key]);
  const entries = (await h.runtime.monitor(chat.id)).entries;
  const results = entries
    .flatMap((entry) => entry.model ?? [])
    .filter((message) => message.role === 'toolResult' && message.toolName === 'page_list');
  assert.equal(results.length, 2);
  assert.ok(results.every((message) => JSON.stringify(message.content).includes(page.id)));
  assert.equal(
    entries
      .flatMap((entry) => entry.model ?? [])
      .filter(
        (message) =>
          message.role === 'assistant' &&
          JSON.stringify(message.content).includes(
            'Your saved page is Synthetic recovery evidence:',
          ),
      ).length,
    1,
  );
  await h.runtime.doctor.tick();
  await h.reopen();
  await h.runtime.doctor.recover();
  assert.equal(runsOf(h, chat.id).length, 2);
  assert.equal(h.runtime.pages.list('owner', { botId: bot.id }).length, 1);
});

test('Doctor never replays mixed writes or resurrects changed original admission', async (t) => {
  let invalidate: (() => void) | null = null;
  const h = await household(t, async ({ requestId }) => {
    if (requestId.startsWith('retry-doctor-')) invalidate?.();
  });
  for (const mode of [
    'mixed_write',
    'mixed_unknown',
    'stopped',
    'sharing',
    'during_admission',
    'legacy',
    'expired',
  ] as const) {
    h.clock.t = Date.now();
    const bot = h.runtime.createBot({
      name: `Guard ${mode}`,
      provider: 'openai',
      model: 'gpt-6-astra',
    });
    const chat = await h.runtime.createChat(bot.id, mode);
    h.script.current = (call) =>
      call.step === 0
        ? { tool: ['page_list', {}] }
        : mode === 'mixed_write' && call.step === 1
          ? { tool: ['publish_page', { title: 'Do not duplicate', html: '<p>Once</p>' }] }
          : mode === 'mixed_unknown' && call.step === 1
            ? { tool: ['list_bots', {}] }
            : { error: OUTAGE };
    await h.send('owner', chat.id, 'List my saved pages');
    await settled(h, chat.id);
    assert.ok(await until(() => caseOf(h, chat.id)));
    const failed = h.runtime.store.latestRun(chat.id)!;
    if (mode === 'stopped') await h.runtime.stop(chat.id);
    if (mode === 'sharing')
      for (const shared of [true, false])
        h.runtime.privacy.share({
          subject: 'bot',
          id: bot.id,
          person: B,
          shared,
          actor: 'owner',
          actionId: randomUUID(),
        });
    invalidate =
      mode === 'during_admission'
        ? () => {
            for (const shared of [true, false])
              h.runtime.privacy.share({
                subject: 'bot',
                id: bot.id,
                person: B,
                shared,
                actor: 'owner',
                actionId: randomUUID(),
              });
          }
        : null;
    if (mode === 'legacy')
      h.runtime.store.db
        .prepare('DELETE FROM run_follow_through WHERE sourceRunId=?')
        .run(failed.id);
    if (mode === 'expired')
      h.runtime.store.db
        .prepare('UPDATE runs SET deadline=? WHERE id=?')
        .run(Date.now() - 1, failed.id);
    const calls = h.calls.length;
    h.script.current = () => ({ text: 'Must not run' });
    await due(h, chat.id);
    assert.equal(runsOf(h, chat.id).length, 1, mode);
    assert.equal(h.calls.length, calls, mode);
    assert.equal(
      h.runtime.pages.list('owner', { botId: bot.id }).length,
      mode === 'mixed_write' ? 1 : 0,
      mode,
    );
    assert.ok(['not_retried', 'stopped', 'superseded'].includes(caseOf(h, chat.id)!.status), mode);
  }
});

test('a reply that used a tool not approved for replay is not retried, and says why', async (t) => {
  const h = await shared();
  const bot = h.runtime.createBot({ name: 'Tooly', provider: 'openai', model: 'gpt-6-astra' });
  const chat = await h.runtime.createChat(bot.id, '');
  h.script.current = (call) =>
    call.id === 'gpt-6-astra'
      ? call.step === 0
        ? { tool: ['list_bots', {}] }
        : { error: PLAN }
      : undefined;
  await h.send('owner', chat.id, 'look around');
  await settled(h, chat.id);
  assert.ok(await until(() => caseOf(h, chat.id)));
  const row = caseOf(h, chat.id)!;
  assert.deepEqual(
    [row.status, row.reason, row.nextAt, row.attempts],
    ['not_retried', 'tools', null, 0],
  );
  assert.deepEqual(await doctorOf(h, chat.id), {
    status: 'not_retried',
    attempts: 0,
    maxAttempts: 3,
    nextAt: null,
    reason: 'tools',
    actionId: null,
  });
  assert.deepEqual(eventsOf(h, row.id), [
    {
      type: 'found',
      kind: 'not_entitled',
      failure: 'This model isn’t included in your OpenAI plan',
      runId: row.runId,
    },
    { type: 'not_eligible', rule: 'tools', kind: 'not_entitled' },
  ]);
  h.script.current = () => undefined;
  await due(h, chat.id);
  await h.runtime.doctor.scan();
  assert.equal(runsOf(h, chat.id).length, 1, 'no retry run');
  assert.equal(casesOf(h, chat.id).length, 1);
});

test('a doctor retry that itself uses tools and then fails is not retried again', async (t) => {
  const h = await shared();
  const { chat } = await failedChat(h);
  await until(() => caseOf(h, chat.id));
  h.script.current = (call) =>
    call.id === 'gpt-6-astra'
      ? call.step === 0
        ? { tool: ['list_bots', {}] }
        : { error: PLAN }
      : undefined;
  await due(h, chat.id);
  assert.ok(await until(() => caseOf(h, chat.id)!.status === 'gave_up'));
  assert.equal(caseOf(h, chat.id)!.reason, 'tools');
  const runs = runsOf(h, chat.id).length;
  await due(h, chat.id);
  assert.equal(runsOf(h, chat.id).length, runs);
  assert.deepEqual(eventsOf(h, caseOf(h, chat.id)!.id).at(-1), {
    type: 'gave_up',
    reason: 'tools',
    attempts: 1,
  });
});

test('the switch: its route validates input, off ends waiting cases and starts none, on looks again, each change is audited, and an attempt re-checks it', async (t) => {
  const h = await household(t);
  const { chat } = await failedChat(h);
  await until(() => caseOf(h, chat.id));
  assert.deepEqual((await h.owner.get('/api/state')).doctorSettings, {
    enabled: true,
    revision: 0,
    waiting: 1,
    lastGaveUpAt: null,
  });
  const post = (body: unknown) => h.owner.post('/api/v1/doctor/settings', body);
  for (const body of [
    {},
    { enabled: 'false', expectedRevision: 0 },
    { enabled: false },
    { enabled: false, expectedRevision: 0, account: 'b-account' },
  ]) {
    assert.equal((await post(body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await h.owner.get('/api/state')).doctorSettings.enabled, true, 'nothing changed');
  assert.equal(
    (await h.owner.post('/api/v1/doctor/run', {})).status,
    200,
    'Run now is a known owner action',
  );
  const off = await post({ enabled: false, expectedRevision: 0 });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  assert.deepEqual([off.body.enabled, off.body.revision > 0], [false, true]);
  assert.deepEqual((await h.owner.get('/api/state')).doctorSettings, {
    enabled: false,
    revision: off.body.revision,
    waiting: 0,
    lastGaveUpAt: null,
  });
  assert.equal(caseOf(h, chat.id)!.status, 'off');
  assert.equal(await doctorOf(h, chat.id), null);
  h.script.current = () => undefined;
  await due(h, chat.id);
  assert.equal(runsOf(h, chat.id).length, 1, 'nothing retried while it is off');
  const second = await failedChat(h, { text: 'another', error: PLAN });
  await h.runtime.doctor.discover(second.chat.id);
  assert.deepEqual(casesOf(h, second.chat.id), []);
  await h.runtime.doctor.scan();
  assert.deepEqual(casesOf(h, second.chat.id), []);
  const stale = await post({ enabled: true, expectedRevision: 0 });
  assert.equal(stale.status, 400, 'a stale revision is refused');
  const on = await post({ enabled: true, expectedRevision: off.body.revision });
  assert.equal(on.status, 200, JSON.stringify(on.body));
  assert.ok(
    await until(
      () =>
        caseOf(h, chat.id)!.status === 'waiting' && caseOf(h, second.chat.id)?.status === 'waiting',
    ),
  );
  assert.equal(
    (
      h.runtime.store.db
        .prepare('SELECT COUNT(*) AS n FROM doctor_cases WHERE chatId=?')
        .get(chat.id) as { n: number }
    ).n,
    1,
    'the same case came back, not a second one',
  );
  assert.deepEqual(typesOf(h, caseOf(h, chat.id)!.id), [
    'found',
    'scheduled',
    'switched_off',
    'resumed',
    'scheduled',
  ]);
  assert.deepEqual(
    h.runtime.store.db
      .prepare("SELECT setting, actor FROM preference_audit WHERE setting LIKE 'doctor%'")
      .all()
      .map((row) => ({ ...row })),
    [
      { setting: 'doctor', actor: 'human' },
      { setting: 'doctor', actor: 'human' },
    ],
  );
  const page = await h.owner.get('/api/v1/doctor');
  assert.deepEqual(
    page.audit
      .filter((row: { type: string }) => row.type === 'switch')
      .map((row: { enabled: boolean }) => row.enabled),
    [true, false],
    'who and when: newest first',
  );
  h.runtime.store.db.prepare('INSERT OR REPLACE INTO doctor_settings VALUES (1,0)').run();
  await due(h, chat.id);
  assert.equal(runsOf(h, chat.id).length, 1);
  assert.equal(caseOf(h, chat.id)!.status, 'off');
});

test('the switch is the workspace’s: off stops everyone’s chats, and no one but the owner can change it', async (t) => {
  const h = await shared();
  const bot = h.runtime.createBot({ name: 'Shared', provider: 'openai', model: 'gpt-6-astra' });
  h.runtime.privacy.share({
    subject: 'bot',
    id: bot.id,
    person: B,
    shared: true,
    actor: 'owner',
    actionId: 'share-1',
  });
  const chat = await h.runtime.createChat(bot.id, 'Mine', null, B);
  h.script.current = () => ({ error: PLAN });
  await h.send(B, chat.id, 'from B');
  await settled(h, chat.id);
  assert.ok(await until(() => caseOf(h, chat.id)), 'another account’s failure is healed too');
  assert.equal(caseOf(h, chat.id)!.account, B);
  for (const body of [{ enabled: false, expectedRevision: h.runtime.doctor.revision() }, {}])
    assert.equal((await h.partner.post('/api/v1/doctor/settings', body)).status, 404);
  assert.equal(h.runtime.doctor.enabled(), true);
  assert.equal(
    (
      await h.owner.post('/api/v1/doctor/settings', {
        enabled: false,
        expectedRevision: h.runtime.doctor.revision(),
      })
    ).status,
    200,
  );
  try {
    assert.equal(caseOf(h, chat.id)!.status, 'off');
    assert.doesNotMatch(
      JSON.stringify(await h.partner.get('/api/state')),
      /doctor/i,
      'the switch change is in no one else’s state or audit',
    );
    const other = await failedChat(h, { account: B, text: 'B again' });
    await h.runtime.doctor.discover(other.chat.id);
    assert.deepEqual(casesOf(h, other.chat.id), [], 'off for B’s chats too');
  } finally {
    await h.owner.post('/api/v1/doctor/settings', {
      enabled: true,
      expectedRevision: h.runtime.doctor.revision(),
    });
  }
});

test('a person’s own Retry or a new message beats a waiting case', async (t) => {
  const h = await shared();
  const one = (await failedChat(h, { text: 'one' })).chat;
  await until(() => caseOf(h, one.id));
  h.script.current = () => undefined;
  assert.equal(
    (await h.owner.post('/api/messages/retry', { chatId: one.id, actionId: randomUUID() })).status,
    202,
  );
  await settled(h, one.id);
  assert.equal(await doctorOf(h, one.id), null);
  await due(h, one.id);
  assert.deepEqual([runsOf(h, one.id).length, caseOf(h, one.id)!.status], [2, 'superseded']);
  const two = (await failedChat(h, { text: 'two' })).chat;
  await until(() => caseOf(h, two.id));
  h.script.current = (call) => ({ error: PLAN, ...(call.id === 'gpt-6-astra' ? {} : {}) });
  await h.send('owner', two.id, 'two again');
  await settled(h, two.id);
  await until(() => casesOf(h, two.id).length === 2);
  assert.deepEqual(
    casesOf(h, two.id).map((c) => c.status),
    ['waiting', 'waiting'],
  );
  assert.equal(
    await doctorOf(h, two.id).then((view) => view.actionId),
    `doctor-${casesOf(h, two.id)[1]!.id}-1`,
    'only the latest turn is shown',
  );
  h.script.current = () => undefined;
  await due(h, two.id);
  assert.deepEqual(
    casesOf(h, two.id).map((c) => c.status),
    ['superseded', 'healed'],
  );
  assert.equal(runsOf(h, two.id).length, 3, 'one retry, of the latest message only');
  assert.equal((await inputsOf(h, two.id)).at(-1)!.model![0]!.content, 'two again');
});

test('Stop while an attempt runs ends the case and nothing retries again', async (t) => {
  const h = await shared();
  const { chat } = await failedChat(h);
  await until(() => caseOf(h, chat.id));
  h.script.current = () => ({ hang: true });
  h.clock.t += 7 * 3600_000;
  await h.runtime.doctor.tick();
  assert.equal(caseOf(h, chat.id)!.status, 'retrying');
  assert.equal(caseOf(h, chat.id)!.attempts, 1, 'persisted before the retry started');
  await h.runtime.stop(chat.id);
  await settled(h, chat.id);
  assert.ok(await until(() => caseOf(h, chat.id)!.status === 'stopped'));
  h.script.current = () => undefined;
  await due(h, chat.id);
  await h.runtime.doctor.scan();
  assert.equal(runsOf(h, chat.id).length, 2);
  assert.deepEqual(
    runsOf(h, chat.id).map((r) => r.status),
    ['failed', 'cancelled'],
  );
  assert.equal(await doctorOf(h, chat.id), null);
});

test('polarity: a resolved chat, a chat that is read-only for the asker and a group chat are left alone', async (t) => {
  const h = await shared();
  const { chat } = await failedChat(h, { text: 'resolved' });
  await until(() => caseOf(h, chat.id));
  const life = h.runtime.conversationLife.metadata(chat.id);
  h.runtime.conversationLife.change({
    chatId: chat.id,
    expectedRevision: life.revision,
    action: 'resolve',
    actionId: randomUUID(),
  });
  h.script.current = () => undefined;
  await due(h, chat.id);
  assert.deepEqual(
    [runsOf(h, chat.id).length, caseOf(h, chat.id)!.status, caseOf(h, chat.id)!.reason],
    [1, 'superseded', 'resolved'],
  );
  const again = await failedChat(h, { text: 'resolved too' });
  await until(() => caseOf(h, again.chat.id));
  h.runtime.store.db.prepare('DELETE FROM doctor_cases WHERE chatId=?').run(again.chat.id);
  const second = h.runtime.conversationLife.metadata(again.chat.id);
  h.runtime.conversationLife.change({
    chatId: again.chat.id,
    expectedRevision: second.revision,
    action: 'resolve',
    actionId: randomUUID(),
  });
  await h.runtime.doctor.discover(again.chat.id);
  assert.deepEqual(casesOf(h, again.chat.id), [], 'a resolved conversation never gets a case');
  const bot = h.runtime.createBot({ name: 'ShareMe', provider: 'openai', model: 'gpt-6-astra' });
  h.runtime.privacy.share({
    subject: 'bot',
    id: bot.id,
    person: B,
    shared: true,
    actor: 'owner',
    actionId: 'share-a',
  });
  const theirs = await h.runtime.createChat(bot.id, 'B chat', null, B);
  h.script.current = () => ({ error: PLAN });
  await h.send(B, theirs.id, 'from B');
  await settled(h, theirs.id);
  await until(() => caseOf(h, theirs.id));
  assert.equal(caseOf(h, theirs.id)!.account, B);
  assert.equal(
    await doctorOf(h, theirs.id, h.partner),
    undefined,
    'the asker is not told either: only the owner knows the doctor',
  );
  assert.equal(
    (await h.owner.get('/api/state')).chats.some((c: { id: string }) => c.id === theirs.id),
    false,
    'a private chat is not in the owner’s state; the page lists it as metadata',
  );
  h.runtime.privacy.share({
    subject: 'bot',
    id: bot.id,
    person: B,
    shared: false,
    actor: 'owner',
    actionId: 'share-b',
  });
  h.script.current = () => undefined;
  await due(h, theirs.id);
  assert.deepEqual(
    [runsOf(h, theirs.id).length, caseOf(h, theirs.id)!.status, caseOf(h, theirs.id)!.reason],
    [1, 'superseded', 'cannot_send'],
  );
});

test('a retry runs as the person who asked, with their own words', async (t) => {
  const h = await shared();
  const bot = h.runtime.createBot({ name: 'ForB', provider: 'openai', model: 'gpt-6-astra' });
  h.runtime.privacy.share({
    subject: 'bot',
    id: bot.id,
    person: B,
    shared: true,
    actor: 'owner',
    actionId: 'share-c',
  });
  const chat = await h.runtime.createChat(bot.id, 'B chat', null, B);
  h.script.current = () => ({ error: PLAN });
  await h.send(B, chat.id, 'B asks');
  await settled(h, chat.id);
  await until(() => caseOf(h, chat.id));
  h.script.current = () => undefined;
  h.clock.t += LADDER.slow[0]!;
  await h.runtime.doctor.tick();
  await settled(h, chat.id);
  await until(() => caseOf(h, chat.id)!.status === 'healed');
  const retried = runsOf(h, chat.id)[1]!;
  assert.equal(h.runtime.requesters.run(retried.id), B);
  assert.equal(
    (
      h.runtime.store.db
        .prepare('SELECT source FROM run_origins WHERE runId=?')
        .get(retried.id) as { source: string }
    ).source,
    'internal',
  );
  const root = h.runtime.store.latestRun(chat.id)!;
  assert.equal(root.rootRunId, runsOf(h, chat.id)[0]!.id);
  assert.equal(
    h.runtime.store.db.prepare('SELECT source FROM run_origins WHERE runId=?').get(root.rootRunId)!
      .source,
    'owner',
  );
});

test('restart in each state: waiting, retrying with no run, retrying with a finished run, and a run that failed while down', async (t) => {
  const h = await household(t);
  const a = (await failedChat(h)).chat;
  await until(() => caseOf(h, a.id));
  const before = caseOf(h, a.id)!;
  await h.reopen();
  assert.deepEqual([caseOf(h, a.id)!.status, caseOf(h, a.id)!.nextAt], ['waiting', before.nextAt]);
  assert.equal(casesOf(h, a.id).length, 1, 'startup did not make a second case');
  h.script.current = () => undefined;
  await due(h, a.id);
  assert.ok(await until(() => caseOf(h, a.id)!.status === 'healed'));
  assert.equal(runsOf(h, a.id).length, 2);

  const b = (await failedChat(h)).chat;
  await until(() => caseOf(h, b.id));
  const row = caseOf(h, b.id)!;
  h.runtime.store.db
    .prepare("UPDATE doctor_cases SET status='retrying', attempts=1, nextAt=? WHERE id=?")
    .run(h.clock.t + 11 * MIN, row.id);
  await h.reopen();
  const back = caseOf(h, b.id)!;
  assert.deepEqual([back.status, back.attempts, back.nextAt! <= h.clock.t], ['waiting', 0, true]);
  h.script.current = () => undefined;
  await h.runtime.doctor.tick();
  await settled(h, b.id);
  assert.ok(await until(() => caseOf(h, b.id)!.status === 'healed'));
  assert.deepEqual(
    runsOf(h, b.id)
      .map((r) => r.requestId)
      .slice(1),
    [`retry-doctor-${row.id}-1`],
    'the same action id, one run',
  );

  const c = (await failedChat(h)).chat;
  await until(() => caseOf(h, c.id));
  const id = caseOf(h, c.id)!.id;
  let doctor = h.runtime.doctor;
  const settle = doctor.settle.bind(doctor);
  doctor.settle = async () => {};
  h.script.current = () => undefined;
  h.clock.t += 7 * 3600_000;
  await doctor.tick();
  await settled(h, c.id);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(caseOf(h, c.id)!.status, 'retrying');
  doctor.settle = settle;
  await h.reopen();
  assert.ok(await until(() => caseOf(h, c.id)!.status === 'healed'));
  assert.deepEqual(
    runsOf(h, c.id)
      .map((r) => r.requestId)
      .slice(1),
    [`retry-doctor-${id}-1`],
  );
  h.clock.t += 7 * 3600_000;
  await h.runtime.doctor.tick();
  assert.equal(runsOf(h, c.id).length, 2);

  const d = (await failedChat(h, { error: OUTAGE })).chat;
  await until(() => caseOf(h, d.id));
  doctor = h.runtime.doctor;
  const settleD = doctor.settle.bind(doctor);
  doctor.settle = async () => {};
  h.clock.t += 2 * MIN;
  await doctor.tick();
  await settled(h, d.id);
  await new Promise((resolve) => setTimeout(resolve, 100));
  doctor.settle = settleD;
  await h.reopen();
  assert.ok(
    await until(() => caseOf(h, d.id)!.status === 'waiting' && caseOf(h, d.id)!.attempts === 1),
  );
  assert.equal(caseOf(h, d.id)!.nextAt, h.clock.t + LADDER.fast[1]!);
  assert.equal(runsOf(h, d.id).length, 2);
});

test('Don’t retry ends the waiting case once, for its asker only, and a replay is harmless', async (t) => {
  const h = await shared();
  const { chat } = await failedChat(h);
  await until(() => caseOf(h, chat.id));
  const view = await doctorOf(h, chat.id);
  const skip = (
    who: Household['owner'],
    { chatId, ...body }: { chatId: string; actionId?: string },
  ) => who.post(`/api/v1/chats/${encodeURIComponent(chatId)}/doctor/skip`, body);
  assert.equal(
    (await skip(h.partner, { chatId: chat.id, actionId: view.actionId })).status,
    404,
    'not the owner',
  );
  for (const body of [
    { chatId: chat.id },
    { chatId: chat.id, actionId: `doctor-${randomUUID()}-1` },
    { chatId: chat.id, actionId: `${view.actionId.slice(0, -1)}2` },
  ]) {
    assert.equal((await skip(h.owner, body)).status, 400, JSON.stringify(body));
  }
  assert.equal(caseOf(h, chat.id)!.status, 'waiting');
  const done = await skip(h.owner, { chatId: chat.id, actionId: view.actionId });
  assert.deepEqual([done.status, done.body], [200, { skipped: true }]);
  assert.equal(caseOf(h, chat.id)!.status, 'skipped');
  const replay = await skip(h.owner, { chatId: chat.id, actionId: view.actionId });
  assert.deepEqual([replay.status, replay.body], [200, { skipped: true, replayed: true }]);
  assert.equal(await doctorOf(h, chat.id), null);
  h.script.current = () => undefined;
  await due(h, chat.id);
  await h.runtime.doctor.scan();
  assert.equal(runsOf(h, chat.id).length, 1, 'it was skipped, and stays skipped');
  const later = (await failedChat(h, { text: 'later' })).chat;
  await until(() => caseOf(h, later.id));
  const laterView = await doctorOf(h, later.id);
  await due(h, later.id);
  assert.equal(
    (await skip(h.owner, { chatId: later.id, actionId: laterView.actionId })).status,
    400,
  );
});

test('a normal account sees nothing of the doctor: no state key, 404 on every route, no activity, no marker in what it reads', async (t) => {
  const h = await shared();
  const bot = h.runtime.createBot({ name: 'ForBQuiet', provider: 'openai', model: 'gpt-6-astra' });
  h.runtime.privacy.share({
    subject: 'bot',
    id: bot.id,
    person: B,
    shared: true,
    actor: 'owner',
    actionId: 'share-n',
  });
  const chat = await h.runtime.createChat(bot.id, 'B chat', null, B);
  h.script.current = () => ({ error: PLAN });
  await h.send(B, chat.id, 'B asks');
  await settled(h, chat.id);
  await until(() => caseOf(h, chat.id));
  const waiting = await h.partner.get(`/api/state?chat=${chat.id}`);
  assert.equal(Object.hasOwn(waiting, 'doctorSettings'), false);
  assert.equal(
    Object.hasOwn(
      waiting.chats.find((c: { id: string }) => c.id === chat.id),
      'doctor',
    ),
    false,
    'the key is omitted, not null',
  );
  assert.equal(Object.hasOwn(await h.owner.get('/api/state'), 'doctorSettings'), true);
  const unknown = async (res: Response) => {
    const { error } = await res.json();
    return [res.status, error.code, error.message];
  };
  const unknownGet = await unknown(
    await fetch(`${h.url}/api/v1/nothing-here`, { headers: { 'x-test-account': B } }),
  );
  const unknownPost = await unknown(
    await fetch(`${h.url}/api/v1/nothing-here`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-account': B },
      body: '{}',
    }),
  );
  for (const path of [
    '/api/v1/doctor',
    '/api/v1/doctor?status=healed',
    '/api/v1/doctor/case?id=x',
    `/api/v1/doctor/case?id=${caseOf(h, chat.id)!.id}`,
  ]) {
    assert.deepEqual(
      await unknown(await fetch(h.url + path, { headers: { 'x-test-account': B } })),
      unknownGet,
      path,
    );
  }
  for (const [path, body] of [
    ['/api/v1/doctor/settings', { enabled: false, expectedRevision: 0 }],
    [`/api/v1/chats/${chat.id}/doctor/skip`, { actionId: `doctor-${caseOf(h, chat.id)!.id}-1` }],
    ['/api/v1/doctor/run', {}],
  ] as const) {
    const res = await fetch(h.url + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-test-account': B },
      body: JSON.stringify(body),
    });
    assert.deepEqual(await unknown(res), unknownPost, path);
  }
  assert.equal(caseOf(h, chat.id)!.status, 'waiting', 'nothing they sent changed it');
  assert.equal(h.runtime.doctor.enabled(), true);
  h.script.current = () => undefined;
  h.clock.t += LADDER.slow[0]!;
  await h.runtime.doctor.tick();
  await settled(h, chat.id);
  await until(() => caseOf(h, chat.id)!.status === 'healed');
  const texts = JSON.stringify([
    await h.partner.get(`/api/state?chat=${chat.id}`),
    await h.partner.get(`/api/v1/chats/${chat.id}/transcript`),
    await h.partner.get('/api/state'),
  ]);
  assert.doesNotMatch(texts, /doctor/i);
  assert.doesNotMatch(texts, /retry-doctor/);
  assert.equal(
    (
      h.runtime.store.db
        .prepare(
          "SELECT COUNT(*) AS n FROM activity WHERE kind='doctor' OR text LIKE '%Botroom is trying%' OR text LIKE '%doctor%'",
        )
        .get() as { n: number }
    ).n,
    0,
  );
  const entries = await inputsOf(h, chat.id);
  assert.deepEqual(Object.keys(entries[1]!.data!).sort(), [
    'coordinator',
    'retryOf',
    'runId',
    'slice',
    'token',
  ]);
  assert.equal(entries[1]!.data!.coordinator, true);
  assert.equal(entries[1]!.data!.slice, 2);
  const manual = await h.runtime.createChat(bot.id, 'manual', null, B);
  h.script.current = () => ({ error: PLAN });
  await h.send(B, manual.id, 'again');
  await settled(h, manual.id);
  h.script.current = () => undefined;
  assert.equal(
    (await h.partner.post('/api/messages/retry', { chatId: manual.id, actionId: randomUUID() }))
      .status,
    202,
  );
  await settled(h, manual.id);
  const mine = await inputsOf(h, manual.id);
  assert.deepEqual(
    Object.keys(mine[1]!.data!).sort(),
    ['retryOf', 'runId', 'token'],
    'manual owner Retry remains a new owner input, not an automatic continuation',
  );
  assert.equal(
    JSON.stringify(await h.partner.get(`/api/state?chat=${manual.id}`)).includes(
      `retry-${caseOf(h, chat.id)!.id}`,
    ),
    false,
  );
});

test('the owner’s page lists the whole workspace, and a private chat of another account shows metadata only', async (t) => {
  const h = await household(t);
  const { chat: theirs, bot } = await failedChat(h, {
    account: B,
    text: 'my secret plan',
    title: 'B’s private title',
  });
  const { chat: mine } = await failedChat(h, { text: 'my own request', title: 'Owner title' });
  await until(() => caseOf(h, theirs.id) && caseOf(h, mine.id));
  assert.equal(h.runtime.privacy.canSeeChat('owner', theirs.id), false, 'a private chat of B');
  const page = await h.owner.get('/api/v1/doctor');
  assert.equal(page.cases.length, 2);
  const [first, second] = page.cases;
  assert.deepEqual(
    first.chat,
    { id: mine.id, botId: mine.botId, title: 'Owner title' },
    'newest first',
  );
  assert.deepEqual(
    [
      second.private,
      second.chat,
      second.bot.name,
      second.kind,
      second.failure,
      second.status,
      second.attempts,
    ],
    [
      true,
      null,
      bot.name,
      'not_entitled',
      'This model isn’t included in your OpenAI plan',
      'waiting',
      0,
    ],
  );
  assert.equal(second.mine, false);
  const raw = JSON.stringify(page);
  for (const secret of ['my secret plan', 'B’s private title', theirs.id])
    assert.equal(raw.includes(secret), false, secret);
  assert.equal(raw.includes('my own request'), false, 'no message bodies, ever');
  h.script.current = () => undefined;
  await due(h, theirs.id);
  await due(h, mine.id);
  const detail = await h.owner.get(
    `/api/v1/doctor/case?id=${h.runtime.doctor.refOf(caseOf(h, theirs.id)!.id)}`,
  );
  assert.deepEqual(
    detail.events.map((e: { type: string }) => e.type),
    ['found', 'scheduled', 'attempt_started', 'run_started', 'healed'],
  );
  assert.equal(JSON.stringify(detail).includes('runId'), false);
  const listed = JSON.stringify([await h.owner.get('/api/v1/doctor'), detail]);
  for (const secret of [
    theirs.id,
    caseOf(h, theirs.id)!.id,
    ...runsOf(h, theirs.id).map((run) => run.id),
  ])
    assert.equal(listed.includes(secret), false, `${secret} leaked`);
  const own = await h.owner.get(
    `/api/v1/doctor/case?id=${h.runtime.doctor.refOf(caseOf(h, mine.id)!.id)}`,
  );
  assert.ok(
    own.events.find((e: { type: string }) => e.type === 'run_started').runId,
    'their own chat keeps its run links',
  );
  assert.deepEqual(own.case.chat, { id: mine.id, botId: mine.botId, title: 'Owner title' });
});
