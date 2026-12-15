import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { ProviderKeys } from '../../server/vault/provider-keys.ts';
import { Costs } from '../../server/spend/costs.ts';
import { Voice, LIMITS } from '../../server/voice/voice.ts';
import { Store } from '../../server/store/store.ts';
import { Execution } from '../../server/execution/execution.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { createHttpApp } from '../../server/http/app.ts';
import { createSettingsApplications } from '../../server/application/settings-adapter.ts';
import { usageReport } from '../../server/spend/usage-report.ts';
import { CostBudgets } from '../../server/spend/cost-budgets.ts';
import { Privacy } from '../../server/access/index.ts';
import {
  fakeSpeechProvider,
  GROQ_A,
  GROQ_B,
  DG_A,
  DG_B,
  MP3,
  WEBM,
} from '../support/voice-fixture.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { HttpRuntime } from '../../server/entry/index.ts';
import type { Access } from '../../server/access/index.ts';
import type { BrowserVoice, VoiceOptions } from '../../server/voice/index.ts';

type Audio = Exclude<Awaited<ReturnType<Voice['speak']>>, BrowserVoice>;
type Heard = Exclude<Awaited<ReturnType<Voice['transcribe']>>, BrowserVoice>;
type SettingsInput = Parameters<typeof createSettingsApplications>[0];
type Setup = Awaited<ReturnType<typeof setup>>;
type Failure = { code: string; status: number; message: string; name: string };

const SECRET = 'test-secret-that-is-long-enough-1234';
const ROOMY_MS = 10_000;
async function setup(
  t: TestContext,
  options: Partial<VoiceOptions> = {},
  providerOptions?: Parameters<typeof fakeSpeechProvider>[0],
) {
  const provider = await fakeSpeechProvider(providerOptions);
  const db = new DatabaseSync(':memory:');
  const keys = new ProviderKeys(db, SECRET),
    costs = new Costs(db);
  const voice = new Voice({
    db,
    keys,
    costs,
    endpoints: provider.endpoints,
    timeoutMs: ROOMY_MS,
    ...options,
  });
  t.after(() => provider.close());
  return {
    provider,
    db,
    keys,
    costs,
    voice,
    events: () => costs.events({ account: 'a', from: 0, to: Date.now() + 1 }),
  };
}
const dg = async (voice: Voice, account: string, key: string) => {
  await voice.addKey(account, 'deepgram', key);
  return voice.configure(account, { ttsEngine: 'deepgram' });
};
async function arrived(f: Setup, path: string, count: number) {
  const deadline = Date.now() + ROOMY_MS;
  while (f.provider.calls.filter((call) => call.path === path).length < count) {
    assert.ok(Date.now() < deadline, `${count} call(s) to ${path} arrived`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
const reject = (promise: Promise<unknown>, code: string, status?: number) =>
  assert.rejects(promise, (error: Failure) => {
    assert.equal(error.code, code);
    if (status) assert.equal(error.status, status);
    return true;
  });

test('transcribe sends the recording to Groq with the account key, parses codec parameters, and records one cost event', async (t) => {
  const f = await setup(t);
  await f.voice.addKey('a', 'groq', GROQ_A);
  const out = await f.voice.transcribe('a', {
    bytes: WEBM,
    type: 'audio/webm;codecs=opus',
    botId: 'bot-1',
    chatId: 'chat-1',
  });
  assert.deepEqual(out, { text: 'Hello there.', seconds: 12.4, provider: 'groq', cap: 'ok' });
  const call = f.provider.calls.at(-1);
  assert.equal(call!.auth, GROQ_A);
  assert.equal(call!.fields!.model, 'whisper-large-v3-turbo');
  assert.equal(call!.fields!.response_format, 'verbose_json');
  assert.deepEqual(call!.file, { name: 'recording.webm', type: 'audio/webm', size: WEBM.length });
  const [event, ...rest] = f.events();
  assert.equal(rest.length, 0);
  assert.equal(event!.source, 'speech');
  assert.equal(event!.kind, 'transcription');
  assert.equal(event!.pricing, 'metered');
  assert.equal(event!.resource, 'groq/whisper-large-v3-turbo');
  assert.equal(event!.botId, 'bot-1');
  assert.equal(event!.chatId, 'chat-1');
  assert.deepEqual(event!.quantity, { seconds: 12.4 });
  assert.equal(event!.amountMicros, Math.round((12.4 * 0.04 * 1e6) / 3600));
  assert.ok(!JSON.stringify(event).includes('Hello'), 'the ledger never holds what was said');
});

test('a short recording is billed for the provider’s ten-second minimum', async (t) => {
  const f = await setup(t);
  f.provider.state.stt.body = { text: 'Yes.', duration: 1.2, segments: [] };
  await f.voice.addKey('a', 'groq', GROQ_A);
  await f.voice.transcribe('a', { bytes: WEBM, type: 'audio/ogg' });
  assert.equal(f.events()[0]!.amountMicros, Math.round((10 * 0.04 * 1e6) / 3600));
  assert.equal(f.provider.calls.at(-1)!.file!.name, 'recording.ogg');
});

test('duration falls back to the last segment when the provider omits it; silence returns no text', async (t) => {
  const f = await setup(t);
  await f.voice.addKey('a', 'groq', GROQ_A);
  f.provider.state.stt.body = fake<typeof f.provider.state.stt.body>({
    text: 'Hi',
    segments: [
      { end: 3, no_speech_prob: 0.1 },
      { end: 14.5, no_speech_prob: 0.2 },
    ],
  });
  assert.equal(
    ((await f.voice.transcribe('a', { bytes: WEBM, type: 'audio/mp4' })) as Heard).seconds,
    14.5,
  );
  f.provider.state.stt.body = {
    text: 'Thank you.',
    duration: 5,
    segments: [{ end: 5, no_speech_prob: 0.97 }],
  };
  assert.equal(
    ((await f.voice.transcribe('a', { bytes: WEBM, type: 'audio/webm' })) as Heard).text,
    '',
  );
});

test('provider failures become plain errors, never echo the provider body, and are not billed', async (t) => {
  const f = await setup(t);
  await f.voice.addKey('a', 'groq', GROQ_A);
  for (const [status, code] of [
    [401, 'bad_key'],
    [403, 'bad_key'],
    [402, 'no_credit'],
    [413, 'too_large'],
    [429, 'rate_limited'],
    [500, 'provider_error'],
  ] as [number, string][]) {
    f.provider.state.stt.status = status;
    await assert.rejects(
      f.voice.transcribe('a', { bytes: WEBM, type: 'audio/webm' }),
      (error: Failure) => {
        assert.equal(error.code, code);
        assert.ok(!error.message.includes(GROQ_A), 'the key is not echoed');
        assert.ok(!error.message.includes('secret'), 'the provider body is not echoed');
        return true;
      },
    );
  }
  assert.equal(f.events().length, 0);
});

test('a hung provider times out, and the account can record again afterwards', async (t) => {
  const f = await setup(t);
  await f.voice.addKey('a', 'groq', GROQ_A);
  f.voice.timeoutMs = 150;
  f.provider.state.stt.delayMs = 600;
  await reject(f.voice.transcribe('a', { bytes: WEBM, type: 'audio/webm' }), 'timeout', 504);
  f.voice.timeoutMs = ROOMY_MS;
  f.provider.state.stt.delayMs = 0;
  assert.equal(
    ((await f.voice.transcribe('a', { bytes: WEBM, type: 'audio/webm' })) as Heard).text,
    'Hello there.',
  );
});

test('one recording per account at a time: the slot is held until the provider answers, then freed; other accounts are unaffected', async (t) => {
  const f = await setup(t);
  await f.voice.addKey('a', 'groq', GROQ_A);
  await f.voice.addKey('b', 'groq', GROQ_B);
  let release!: (value?: unknown) => void;
  f.provider.state.stt.delayUntil = new Promise((resolve) => {
    release = resolve;
  });
  const first = f.voice.transcribe('a', { bytes: WEBM, type: 'audio/webm' });
  await arrived(f, '/groq/audio/transcriptions', 1);
  await reject(f.voice.transcribe('a', { bytes: WEBM, type: 'audio/webm' }), 'busy', 429);
  const other = f.voice.transcribe('b', { bytes: WEBM, type: 'audio/webm' });
  await arrived(f, '/groq/audio/transcriptions', 2);
  release();
  assert.equal(((await first) as Heard).text, 'Hello there.');
  assert.equal(((await other) as Heard).text, 'Hello there.');
  f.provider.state.stt.delayUntil = null;
  assert.equal(
    ((await f.voice.transcribe('a', { bytes: WEBM, type: 'audio/webm' })) as Heard).text,
    'Hello there.',
  );
  f.provider.state.stt.status = 500;
  await reject(f.voice.transcribe('a', { bytes: WEBM, type: 'audio/webm' }), 'provider_error');
  f.provider.state.stt.status = 200;
  assert.equal(
    ((await f.voice.transcribe('a', { bytes: WEBM, type: 'audio/webm' })) as Heard).text,
    'Hello there.',
  );
});

test('keys never cross accounts: an account without its own key sends nothing, and each call carries only its own key', async (t) => {
  const f = await setup(t);
  await f.voice.addKey('a', 'groq', GROQ_A);
  await dg(f.voice, 'b', DG_B);
  const calls = f.provider.calls.length;
  await reject(f.voice.transcribe('b', { bytes: WEBM, type: 'audio/webm' }), 'missing_key', 409);
  await reject(f.voice.speak('a', { text: 'hello', provider: 'deepgram' }), 'missing_key', 409);
  assert.equal(f.provider.calls.length, calls, 'no provider call without the account’s own key');
  await f.voice.addKey('b', 'groq', GROQ_B);
  await dg(f.voice, 'a', DG_A);
  await f.voice.transcribe('a', { bytes: WEBM, type: 'audio/webm' });
  await f.voice.transcribe('b', { bytes: WEBM, type: 'audio/webm' });
  assert.deepEqual(
    f.provider.calls.slice(-2).map((c) => c.auth),
    [GROQ_A, GROQ_B],
  );
  await f.voice.speak('a', { text: 'same words' });
  await f.voice.speak('b', { text: 'same words' });
  assert.deepEqual(
    f.provider.calls.slice(-2).map((c) => c.auth),
    [DG_A, DG_B],
    'the same text is not served from another account’s cache',
  );
  assert.equal(f.costs.events({ account: 'b', from: 0, to: Date.now() + 1 }).length, 2);
  assert.equal(f.costs.events({ account: 'a', from: 0, to: Date.now() + 1 }).length, 2);
});

test('premium read-aloud: mp3 from the account’s Deepgram voice, cached, billed by character once', async (t) => {
  const f = await setup(t);
  await dg(f.voice, 'a', DG_A);
  const first = (await f.voice.speak('a', { text: 'Hello world.', botId: 'bot-1' })) as Audio;
  assert.equal(first.cached, false);
  assert.deepEqual(first.bytes, MP3);
  const call = f.provider.calls.at(-1);
  assert.equal(call!.query.model, 'aura-2-thalia-en');
  assert.equal(call!.query.encoding, 'mp3');
  assert.equal(call!.text, 'Hello world.');
  const again = (await f.voice.speak('a', { text: 'Hello world.' })) as Audio;
  assert.equal(again.cached, true);
  assert.equal(f.provider.calls.filter((c) => c.path === '/dg/v1/speak').length, 1);
  const [event, ...rest] = f.events();
  assert.equal(rest.length, 0);
  assert.equal(event!.kind, 'speech_synthesis');
  assert.equal(event!.amountMicros, 12 * 30);
  assert.deepEqual(event!.quantity, { characters: 12 });
  assert.ok(!JSON.stringify(event).includes('Hello'));
});

test('cache race: duplicate requests wait for the one provider call and pay once, even when the first caller leaves; a failed call is retried, not cached', async (t) => {
  const f = await setup(t);
  await dg(f.voice, 'a', DG_A);
  let release!: (value?: unknown) => void;
  f.provider.state.tts.delayUntil = new Promise((resolve) => {
    release = resolve;
  });
  const leaving = new AbortController();
  const left = assert.rejects(f.voice.speak('a', { text: 'Race me.', signal: leaving.signal }));
  const all = [1, 2, 3, 4].map(() => f.voice.speak('a', { text: 'Race me.' }));
  await arrived(f, '/dg/v1/speak', 1);
  leaving.abort();
  await left;
  release();
  const results = (await Promise.all(all)) as Audio[];
  assert.equal(f.provider.calls.filter((c) => c.path === '/dg/v1/speak').length, 1);
  for (const audio of results) assert.deepEqual([audio.bytes, audio.cached], [MP3, true]);
  assert.equal(f.events().length, 1);
  assert.equal(f.voice.reserved.size, 0);
  assert.equal(f.voice.inflight.size, 0);
  f.provider.state.tts.delayUntil = null;
  f.provider.state.tts.status = 500;
  await reject(f.voice.speak('a', { text: 'Fails first.' }), 'provider_error');
  f.provider.state.tts.status = 200;
  assert.equal(
    ((await f.voice.speak('a', { text: 'Fails first.' })) as Audio).cached,
    false,
    'the failure was not remembered',
  );
  assert.equal(f.events().length, 2, 'successful speech responses write usage once');
  assert.equal(
    f.voice.view('a').unknownHolds.length,
    1,
    'the successful retry keeps the earlier uncertain hold',
  );
});

async function http(t: TestContext, options?: Partial<VoiceOptions>) {
  const f = await setup(t, options);
  const store = new Store(':memory:');
  const execution = new Execution(store.db);
  const bot = store.createBot({
    name: 'Test',
    instructions: 'Test',
    provider: 'test',
    model: 'test',
  });
  store.addChat('chat', bot.id, 'Test');
  const privacy = new Privacy(store);
  privacy.recordBot(bot.id, 'account:a');
  privacy.recordChat('chat', 'account:a');
  privacy.migrate();
  const voice = new Voice({
    db: store.db,
    keys: new ProviderKeys(store.db, SECRET),
    costs: new Costs(store.db),
    endpoints: f.provider.endpoints,
  });
  const runtime = fake<Omit<HttpRuntime, 'voice'> & { voice: Voice; models: unknown }>({
    store,
    execution,
    privacy,
    voice,
    costs: voice.costs,
    budgets: new CostBudgets(store.db),
    models: [],
    snapshot: async () => ({}),
  });
  const access = fake<Access>({
    identity: async (headers) => ({
      accountId: (headers as Record<string, string>)['x-test-account'],
      context: 'ctx',
      owner: false,
    }),
  });
  const server = createHttpServer(runtime, { access, publicOrigin: 'http://127.0.0.1' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    execution.close();
    store.close();
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const settings = createSettingsApplications({
    runtime,
    privacy,
    assertPrincipal: async () => {},
    trustOf: () => fake<ReturnType<SettingsInput['trustOf']>>({}),
  });
  const app = createHttpApp(
    fake<Parameters<typeof createHttpApp>[0]>({
      position: (() => undefined) as unknown as () => null,
      ...settings,
    }),
  );
  const call = (who: string, path: string, init?: RequestInit) =>
    app.fetch(new Request('http://127.0.0.1' + path, init), {
      principal: { account: `account:${who}`, accountId: who, context: 'ctx' },
    }) as Promise<Response>;
  const as = (who: string, headers = {}) => ({
    json: (path: string, body: unknown, extra = {}) =>
      call(who, path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers, ...extra },
        body: JSON.stringify(body),
      }),
    get: (path: string) => call(who, path),
    raw: (path: string, body: BodyInit, type: string, extra = {}) =>
      call(who, path, { method: 'POST', headers: { 'content-type': type, ...extra }, body }),
  });
  return { ...f, store, runtime, url, as, bot };
}

test('every response sets the same-origin frame policy, blob media and microphone permission', async (t) => {
  const h = await http(t);
  const res = await fetch(`${h.url}/api/state`, { headers: { 'x-test-account': 'a' } });
  assert.equal(
    res.headers.get('content-security-policy'),
    "default-src 'self'; img-src 'self' blob: data:; style-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; media-src blob:; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  );
  assert.equal(
    res.headers.get('permissions-policy'),
    'microphone=(self), camera=(), geolocation=()',
  );
  const csp = res.headers.get('content-security-policy');
  assert.ok(
    !/unsafe|\*|https?:/.test(csp!.replace(" 'wasm-unsafe-eval'", '')),
    'no wildcard, unsafe or remote source',
  );
});

test('the voice routes: keys per account, dictation with a context header, read-aloud audio, cost lines on the chat’s bot', async (t) => {
  const h = await http(t);
  const a = h.as('a'),
    b = h.as('b');
  assert.equal((await a.json('/api/v1/voice/keys', { provider: 'groq', key: GROQ_A })).status, 200);
  assert.equal((await a.json('/api/v1/voice/keys', { provider: 'groq', key: 'nope' })).status, 400);
  assert.equal(
    (await a.json('/api/v1/voice/keys', { provider: 'groq', key: GROQ_A, account: 'account:b' }))
      .status,
    400,
    'no field names another account',
  );
  assert.equal(
    (await a.json('/api/v1/voice/keys', { provider: 'groq', key: GROQ_A, extra: 1 })).status,
    400,
  );
  const mine = (await (await a.get('/api/v1/voice')).json()).data,
    theirs = (await (await b.get('/api/v1/voice')).json()).data;
  assert.equal(mine.keys.groq.connected, true);
  assert.equal(theirs.keys.groq.connected, false);
  assert.ok(!JSON.stringify(mine).includes(GROQ_A));

  const ctx = { 'x-botroom-context': 'ctx' };
  const noContext = await a.raw('/api/v1/voice/transcribe', WEBM, 'audio/webm;codecs=opus');
  assert.equal(noContext.status, 409);
  const done = await a.raw(
    '/api/v1/voice/transcribe?chat=chat',
    WEBM,
    'audio/webm;codecs=opus',
    ctx,
  );
  assert.equal(done.status, 200, JSON.stringify(await done.clone().json()));
  assert.equal((await done.json()).data.text, 'Hello there.');
  const event = h.runtime.costs!.events({ account: 'account:a', from: 0, to: Date.now() + 1 })[0];
  assert.equal(event!.chatId, 'chat');
  assert.equal(event!.botId, h.bot.id);
  assert.equal(
    h.runtime.costs!.events({ account: 'account:b', from: 0, to: Date.now() + 1 }).length,
    0,
  );
  const missing = await b.raw('/api/v1/voice/transcribe', WEBM, 'audio/webm', ctx);
  assert.equal(missing.status, 409);
  assert.equal((await missing.json()).error.reason, 'missing_key');
  assert.equal((await b.json('/api/v1/voice/keys', { provider: 'groq', key: GROQ_B })).status, 200);
  const calls = h.provider.calls.length,
    billed = h.runtime.costs!.events({ account: 'account:b', from: 0, to: Date.now() + 1 }).length;
  const hidden = await b.raw('/api/v1/voice/transcribe?chat=chat', WEBM, 'audio/webm', ctx);
  const gone = await b.raw('/api/v1/voice/transcribe?chat=nope', WEBM, 'audio/webm', ctx);
  assert.equal(hidden.status, gone.status);
  assert.deepEqual((await hidden.json()).error.message, (await gone.json()).error.message);
  assert.equal(h.provider.calls.length, calls);
  assert.equal(
    h.runtime.costs!.events({ account: 'account:b', from: 0, to: Date.now() + 1 }).length,
    billed,
  );
  await b.json('/api/v1/voice/keys/remove', { provider: 'groq' });
  assert.equal(
    (await a.raw('/api/v1/voice/transcribe?chat=does-not-exist', WEBM, 'audio/webm', ctx)).status,
    404,
    'an unknown chat is refused before anything is sent',
  );
  assert.equal(
    (await a.raw('/api/v1/voice/transcribe', Buffer.alloc(100), 'text/plain', ctx)).status,
    400,
    'a recording is audio',
  );
  assert.equal(
    (
      await a.raw(
        '/api/v1/voice/transcribe',
        Buffer.alloc(LIMITS.maxAudioBytes + 10, 1),
        'audio/webm',
        ctx,
      )
    ).status,
    413,
  );

  assert.equal(
    (await a.json('/api/v1/voice/keys', { provider: 'deepgram', key: DG_A })).status,
    200,
  );
  assert.equal((await a.json('/api/v1/voice/settings', { ttsEngine: 'deepgram' })).status, 200);
  const speak = await a.json('/api/v1/voice/speak', { text: 'Hi there.' }, ctx);
  assert.equal(speak.status, 200);
  assert.equal(speak.headers.get('content-type'), 'audio/mpeg');
  assert.deepEqual(Buffer.from(await speak.arrayBuffer()), MP3);
  assert.equal(
    (await a.json('/api/v1/voice/speak', { text: 'Hi', voice: 'aura-x' }, ctx)).status,
    400,
    'the voice comes from settings, not the request',
  );
  assert.equal((await b.json('/api/v1/voice/speak', { text: 'Hi there.' }, ctx)).status, 409);
  assert.equal(
    (await a.json('/api/v1/voice/settings', { speed: 1.5, autoRead: true })).status,
    200,
  );
  assert.equal((await a.json('/api/v1/voice/settings', { speed: 9 })).status, 400);
  assert.equal((await b.get('/api/v1/voice').then((r) => r.json())).data.autoRead, false);
  assert.equal((await a.json('/api/v1/voice/keys/remove', { provider: 'groq' })).status, 200);
  assert.equal(
    (await a.get('/api/v1/voice').then((r) => r.json())).data.keys.groq.connected,
    false,
  );
});

test('speech costs show in the Usage report as their own money source and the Voice job', async (t) => {
  const f = await setup(t);
  await f.voice.addKey('a', 'groq', GROQ_A);
  await dg(f.voice, 'a', DG_A);
  f.provider.state.stt.body = { text: 'Hi', duration: 60, segments: [] };
  await f.voice.transcribe('a', { bytes: WEBM, type: 'audio/webm', botId: 'bot-1' });
  await f.voice.speak('a', { text: 'x'.repeat(1000), botId: 'bot-1' });
  const report = usageReport({
    costs: f.costs,
    budgets: new CostBudgets(f.db),
    account: 'a',
    owner: false,
    timezone: 'UTC',
  });
  const today = report.daily.reduce((sum, d) => sum + (d.money.speech ?? 0), 0);
  assert.equal(today, Math.round((60 * 0.04 * 1e6) / 3600) + 30_000);
  assert.deepEqual(
    report.jobs.filter((j) => j.job === 'voice').map((j) => j.events),
    [2],
  );
  assert.equal(report.bots[0]!.model, null, 'speech never becomes a bot’s main model');
});

async function capped(t: TestContext, capUsd: number | null) {
  const f = await setup(t);
  const budgets = new CostBudgets(f.db);
  const voice = new Voice({
    db: f.db,
    keys: f.keys,
    costs: f.costs,
    endpoints: f.provider.endpoints,
    budgets,
    periodStart: () => 0,
  });
  await voice.addKey('a', 'groq', GROQ_A);
  await dg(voice, 'a', DG_A);
  if (capUsd !== null) budgets.setCap('a', 'speech', capUsd);
  return { ...f, voice, budgets };
}

test('speech limit: ok below 80%, warning from 80%, then new paid calls stop with a plain message and nothing is sent', async (t) => {
  const f = await capped(t, 0.01);
  assert.equal(f.voice.view('a').cap.state, 'ok');
  await f.voice.speak('a', { text: 'x'.repeat(250) });
  assert.deepEqual(f.voice.view('a').cap, { capMicros: 10_000, spentMicros: 7_500, state: 'ok' });
  await f.voice.speak('a', { text: 'y'.repeat(20) });
  assert.equal(f.voice.view('a').cap.state, 'warning');
  assert.equal(
    ((await f.voice.speak('a', { text: 'z'.repeat(70) })) as Audio).cached,
    false,
    'a warning still lets the call through',
  );
  assert.equal(f.voice.view('a').cap.state, 'reached');
  const calls = f.provider.calls.length;
  await assert.rejects(f.voice.speak('a', { text: 'new words' }), (error: Failure) => {
    assert.equal(error.code, 'cap_reached');
    assert.equal(error.status, 402);
    assert.match(
      error.message,
      /monthly speech limit is reached \(\$0\.01\).*browser voice and your own servers still work/,
    );
    return true;
  });
  await reject(f.voice.transcribe('a', { bytes: WEBM, type: 'audio/webm' }), 'cap_reached');
  assert.equal(f.provider.calls.length, calls, 'nothing reached a provider at the limit');
  assert.equal(f.events().length, 3, 'and nothing was billed');
});

test('speech limit: audio already cached or in flight is free, a raised limit lifts the stop, no limit never stops anything, other accounts are unaffected', async (t) => {
  const f = await capped(t, 0.01);
  await f.voice.speak('a', { text: 'x'.repeat(400) });
  assert.equal(
    ((await f.voice.speak('a', { text: 'x'.repeat(400) })) as Audio).cached,
    true,
    'a cache hit costs nothing, so it is not refused',
  );
  await reject(f.voice.speak('a', { text: 'other' }), 'cap_reached');
  f.budgets.setCap('a', 'speech', 5);
  assert.equal(((await f.voice.speak('a', { text: 'other' })) as Audio).cached, false);
  f.budgets.setCap('a', 'speech', null);
  assert.equal(f.voice.view('a').cap.state, 'ok');
  const other = new Voice({
    db: f.db,
    keys: f.keys,
    costs: f.costs,
    endpoints: f.provider.endpoints,
    budgets: f.budgets,
    periodStart: () => 0,
  });
  f.budgets.setCap('a', 'speech', 0.01);
  await other.addKey('b', 'groq', GROQ_B);
  assert.equal(
    ((await other.transcribe('b', { bytes: WEBM, type: 'audio/webm' })) as Heard).text,
    'Hello there.',
    'b has no limit and spent nothing',
  );
});

test('speech limit: a burst at the edge is held back by what is already in flight', async (t) => {
  const f = await capped(t, 0.01);
  let release!: (value?: unknown) => void;
  f.provider.state.tts.delayUntil = new Promise((resolve) => {
    release = resolve;
  });
  const burst = ['a'.repeat(170), 'b'.repeat(170)].map((text) => f.voice.speak('a', { text }));
  await arrived(f, '/dg/v1/speak', 2);
  await reject(f.voice.speak('a', { text: 'c'.repeat(10) }), 'cap_reached');
  release();
  await Promise.all(burst);
  assert.equal(f.voice.view('a').cap.spentMicros, 10_200);
  assert.equal(f.voice.reserved.size, 0);
});

test('speech limit: a failed response keeps its hold; the transcript reports observed spend', async (t) => {
  const f = await capped(t, 0.01);
  f.provider.state.tts.status = 500;
  await reject(f.voice.speak('a', { text: 'x'.repeat(100) }), 'provider_error');
  assert.equal(f.voice.reserved.size, 1);
  assert.equal(f.voice.view('a').cap.spentMicros, 0);
  assert.match(f.voice.view('a').unknownHolds[0]!.reason!, /Final usage is unknown/);
  f.provider.state.stt.body = { text: 'Hi', duration: 600, segments: [] };
  assert.equal(
    ((await f.voice.transcribe('a', { bytes: WEBM, type: 'audio/webm' })) as Heard).cap,
    'ok',
  );
  f.provider.state.stt.body = { text: 'Hi', duration: 200, segments: [] };
  assert.equal(
    ((await f.voice.transcribe('a', { bytes: WEBM, type: 'audio/webm' })) as Heard).cap,
    'warning',
  );
});
