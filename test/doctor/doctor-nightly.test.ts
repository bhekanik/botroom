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
import { LADDER } from '../../server/doctor/doctor.ts';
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

import type { DoctorCaseRow, NightlyResult } from '../../server/doctor/index.ts';
import type { RuntimeOptions } from '../../server/runtime/compose.ts';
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
const MIN = 60_000;
const HOUR = 3600_000;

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
        judge: { generate: async () => '{"judgements":[]}' },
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
  });
  return h as typeof h & {
    url: string;
    owner: ReturnType<typeof as>;
    partner: ReturnType<typeof as>;
    as: typeof as;
    send: (account: string, chatId: string, text: string) => Promise<unknown>;
    reopen(): Promise<void>;
  };
}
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

async function oldFailure(
  h: Household,
  {
    ageHours,
    text = 'plan my week',
    error = PLAN,
  }: { ageHours?: number; text?: string; error?: string } = {},
) {
  const bot = h.runtime.createBot({
    name: `Bot${randomUUID().slice(0, 4)}`,
    provider: 'openai',
    model: 'gpt-6-astra',
  });
  const chat = await h.runtime.createChat(bot.id, '');
  if (doctor(h).enabled())
    doctor(h).set('owner', false, { expectedRevision: doctor(h).revision() });
  h.script.current = (call) => (call.id === 'gpt-6-astra' ? { error } : undefined);
  await h.send('owner', chat.id, text);
  await settled(h, chat.id);
  db(h)
    .prepare('UPDATE runs SET created=? WHERE chatId=?')
    .run(h.clock.t - ageHours! * HOUR, chat.id);
  doctor(h).set('owner', true, { expectedRevision: doctor(h).revision() });
  assert.equal(
    casesOf(h).filter((row) => row.chatId === chat.id).length,
    0,
    'nobody has a case for it yet',
  );
  return { bot, chat };
}
function spy(h: Household) {
  const sweeps: NightlyResult[] = [],
    real = nightly(h).sweep.bind(nightly(h));
  nightly(h).sweep = async () => {
    const result = await real();
    sweeps.push(result);
    return result;
  };
  return sweeps;
}
const LONDON = 'Europe/London';

test("failures from 25 hours to exactly 72 hours old are the nightly checkup's and the live doctor's ladder heals them; one a millisecond older is past the checkup", async (t) => {
  const h = await household(t);
  const recent = await oldFailure(h, { ageHours: 25 });
  const edge = await oldFailure(h, { ageHours: 72 });
  const ancient = await oldFailure(h, { ageHours: 72 });
  db(h).prepare('UPDATE runs SET created=created-1 WHERE chatId=?').run(ancient.chat.id);
  await doctor(h).scan();
  assert.equal(casesOf(h).length, 0, 'the live doctor looks back 24 hours only');
  const result = await nightly(h).sweep();
  assert.deepEqual(result, { checked: 2, found: 2, retried: 2 });
  assert.deepEqual(
    casesOf(h)
      .map((row) => row.chatId)
      .sort(),
    [recent.chat.id, edge.chat.id].sort(),
    'the failure older than 72 hours got nothing',
  );
  const made = casesOf(h).find((row) => row.chatId === recent.chat.id)!;
  assert.deepEqual(
    [made.chatId, made.status, made.kind, made.attempts, made.account],
    [recent.chat.id, 'waiting', 'not_entitled', 0, 'owner'],
  );
  assert.equal(made.nextAt, h.clock.t + LADDER.slow[0]!, 'the same ladder as a live failure');
  assert.deepEqual(
    eventsOf(h, made.id).map(({ type, by }) => [type, by]),
    [
      ['found', 'nightly'],
      ['scheduled', undefined],
    ],
    'found by the nightly checkup, and said so',
  );
  assert.deepEqual(nightlyEvents(h), [{ checked: 2, found: 2, retried: 2 }]);
  assert.equal(
    (
      db(h).prepare('SELECT COUNT(*) AS n FROM runs WHERE chatId=?').get(ancient.chat.id) as {
        n: number;
      }
    ).n,
    1,
  );
  h.script.current = () => undefined;
  h.clock.t += 31 * MIN;
  await doctor(h).tick();
  await settled(h, recent.chat.id);
  await settled(h, edge.chat.id);
  assert.ok(await until(() => casesOf(h).every((row) => row.status === 'healed')));
  assert.deepEqual(
    db(h)
      .prepare('SELECT status FROM runs WHERE chatId=? ORDER BY created, rowid')
      .all(recent.chat.id)
      .map((r) => r.status),
    ['failed', 'completed'],
  );
  assert.deepEqual(
    eventsOf(h, made.id).map((e) => e.type),
    ['found', 'scheduled', 'attempt_started', 'run_started', 'healed'],
  );
  const before = written(h);
  assert.deepEqual(await nightly(h).sweep(), { checked: 0, found: 0, retried: 0 });
  assert.deepEqual(written(h), before);
  assert.deepEqual(
    nightlyEvents(h),
    [{ checked: 2, found: 2, retried: 2 }],
    'no summary for a sweep with nothing to do',
  );
  assert.deepEqual(
    nightly(h).last,
    { at: h.clock.t, checked: 0, found: 0, retried: 0 },
    'but the page still knows it looked',
  );
});

test('the checkup runs once a night at the chosen time in the workspace timezone, and the default is 02:30', async (t) => {
  const h = await household(t);
  h.runtime.store.setTimezone(LONDON);
  const sweeps = spy(h);
  assert.equal(nightly(h).view().time, '02:30');
  assert.equal(
    (db(h).prepare('SELECT COUNT(*) AS n FROM doctor_nightly').get() as { n: number }).n,
    0,
    'no row means 02:30',
  );
  at(h, '2026-11-04T12:00:00Z');
  await nightly(h).tick();
  at(h, '2026-11-05T02:29:00Z');
  await nightly(h).tick();
  assert.equal(sweeps.length, 0, 'not yet');
  const before = written(h);
  at(h, '2026-11-05T02:30:30Z');
  await nightly(h).tick();
  assert.equal(sweeps.length, 1);
  at(h, '2026-11-05T02:31:00Z');
  await nightly(h).tick();
  at(h, '2026-11-05T20:00:00Z');
  await nightly(h).tick();
  assert.equal(sweeps.length, 1, 'once that night');
  assert.deepEqual(written(h), before, 'a sweep with nothing to do writes nothing');
  at(h, '2026-11-06T02:30:10Z');
  await nightly(h).tick();
  assert.equal(sweeps.length, 2, 'and again the next night');
  assert.deepEqual(nightly(h).view().last, { at: h.clock.t, checked: 0, found: 0, retried: 0 });
  assert.deepEqual((await h.owner.get('/api/v1/doctor')).nightly.last, {
    at: h.clock.t,
    checked: 0,
    found: 0,
    retried: 0,
  });
  h.runtime.store.setTimezone('Asia/Kolkata');
  nightly(h).setTime('owner', '03:10', { expectedRevision: nightly(h).revision() });
  await nightly(h).tick();
  for (const [utc, swept] of [
    ['2026-11-06T21:39:59Z', 2],
    ['2026-11-06T21:40:00Z', 3],
    ['2026-11-07T02:30:30Z', 3],
    ['2026-11-07T03:10:30Z', 3],
    ['2026-11-07T21:40:00Z', 4],
  ] as const) {
    at(h, utc);
    await nightly(h).tick();
    assert.equal(sweeps.length, swept, `03:10 in Kolkata is 21:40 UTC: ${utc}`);
  }
  await h.reopen();
  assert.equal(doctor(h).overview('owner').nightly!.last, null);
});

test('with the switch off, or no workspace timezone, no checkup runs', async (t) => {
  const h = await household(t);
  const sweeps = spy(h);
  at(h, '2026-11-04T12:00:00Z');
  await nightly(h).tick();
  at(h, '2026-11-05T02:31:00Z');
  await nightly(h).tick();
  assert.equal(sweeps.length, 0, 'no timezone');
  assert.equal(nightly(h).view().status, 'needs_timezone');
  h.runtime.store.setTimezone(LONDON);
  at(h, '2026-11-05T03:00:00Z');
  await nightly(h).tick();
  assert.equal(sweeps.length, 0, 'setting the timezone does not run the missed night');
  assert.equal(nightly(h).view().status, 'on');
  doctor(h).set('owner', false, { expectedRevision: doctor(h).revision() });
  assert.equal(nightly(h).view().status, 'off');
  at(h, '2026-11-06T02:31:00Z');
  await nightly(h).tick();
  at(h, '2026-11-07T02:31:00Z');
  await nightly(h).tick();
  assert.equal(sweeps.length, 0, 'off means no checkup');
  doctor(h).set('owner', true, { expectedRevision: doctor(h).revision() });
  at(h, '2026-11-07T02:40:00Z');
  await nightly(h).tick();
  assert.equal(sweeps.length, 0, 'turning it on does not run a night it missed');
  at(h, '2026-11-08T02:31:00Z');
  await nightly(h).tick();
  assert.equal(sweeps.length, 1);
});

test("the time is the owner's alone, audited, revision-checked and strict about its type; nobody else sees the checkup", async (t) => {
  const h = await household(t);
  const view = async () => (await h.owner.get('/api/v1/doctor')).nightly;
  assert.deepEqual(await view(), {
    time: '02:30',
    timezone: null,
    status: 'needs_timezone',
    revision: 0,
    last: null,
  });
  const set = (body: unknown, who = h.owner) => who.post('/api/v1/doctor/settings', body);
  for (const nightlyTime of [230, '3:00', '24:00']) {
    const res = await set({ nightlyTime, expectedRevision: 0 });
    assert.equal(res.status, 400, JSON.stringify(nightlyTime));
  }
  assert.equal((await set({ nightlyTime: '03:00', expectedRevision: '0' })).status, 400);
  assert.equal(
    (await set({ nightlyTime: '03:00', enabled: true, expectedRevision: 0 })).status,
    400,
    'one setting a request',
  );
  assert.equal((await set({ expectedRevision: 0 })).status, 400);
  for (const extra of ['{"__proto__":{"nightlyTime":"03:00"}}', '{"time":"03:00"}']) {
    const body = Object.assign(JSON.parse(extra), { nightlyTime: '03:00', expectedRevision: 0 });
    assert.equal((await set(body)).status, 400, extra);
  }
  assert.equal(
    (db(h).prepare('SELECT COUNT(*) AS n FROM doctor_nightly').get() as { n: number }).n,
    0,
  );
  assert.equal((Object.prototype as Record<string, unknown>).nightlyTime, undefined);
  assert.equal((await set({ nightlyTime: '03:00', expectedRevision: 0 }, h.partner)).status, 404);
  assert.equal((await h.partner.get('/api/v1/doctor')).error !== undefined, true);
  assert.equal((await h.partner.get('/api/state')).doctorSettings, undefined);
  const saved = await set({ nightlyTime: '03:15', expectedRevision: 0 });
  assert.equal(saved.status, 200);
  assert.deepEqual([saved.body.time, saved.body.revision], ['03:15', 1]);
  assert.deepEqual(
    db(h)
      .prepare(
        "SELECT setting, beforeValue, afterValue, actor FROM preference_audit WHERE setting='doctor_nightly'",
      )
      .all()
      .map((row) => ({ ...row })),
    [{ setting: 'doctor_nightly', beforeValue: '"02:30"', afterValue: '"03:15"', actor: 'human' }],
  );
  const stale = await set({ nightlyTime: '04:00', expectedRevision: 0 });
  assert.equal(stale.status, 400);
  assert.match(stale.body.error.message, /revision/i);
  assert.equal((await view()).time, '03:15');
  assert.equal((await set({ nightlyTime: '04:00', expectedRevision: 1 })).status, 200);
  assert.equal(
    (
      await set({
        enabled: false,
        expectedRevision: (await h.owner.get('/api/v1/doctor')).settings.revision,
      })
    ).status,
    200,
  );
  assert.equal((await set({ nightlyTime: '02:30', expectedRevision: 2 })).status, 200);
  assert.equal(
    (db(h).prepare('SELECT COUNT(*) AS n FROM doctor_nightly').get() as { n: number }).n,
    0,
  );
  assert.equal((await view()).status, 'off');
});
