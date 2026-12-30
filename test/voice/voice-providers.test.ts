import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer as createHttpsServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProviderKeys } from '../../server/vault/provider-keys.ts';
import { Costs } from '../../server/spend/costs.ts';
import { CostBudgets } from '../../server/spend/cost-budgets.ts';
import { LIMITS, Voice } from '../../server/voice/voice.ts';
import type { VoiceError } from '../../server/voice/speech-errors.ts';
import { Store } from '../../server/store/store.ts';
import { Execution } from '../../server/execution/execution.ts';
import { createHttpApp } from '../../server/http/app.ts';
import { Privacy } from '../../server/access/index.ts';
import { createSettingsApplications } from '../../server/application/settings-adapter.ts';
import { providerSpec } from '../../server/voice/speech-registry.ts';
import { fakeSpeechProvider, GROQ_A, DG_A, MP3, WEBM } from '../support/voice-fixture.ts';
import {
  fakeSpeechProviders,
  serviceAccount,
  OPENAI_KEY,
  GEMINI_KEY,
  ELEVEN_KEY,
  CARTESIA_KEY,
  LOCAL_TOKEN,
} from '../support/speech-providers-fixture.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { BrowserVoice, VoiceOptions } from '../../server/voice/index.ts';

type Audio = Exclude<Awaited<ReturnType<Voice['speak']>>, BrowserVoice>;
type Heard = Exclude<Awaited<ReturnType<Voice['transcribe']>>, BrowserVoice>;
type Claim = { iss: string; scope: string; aud: string };
type SettingsInput = Parameters<typeof createSettingsApplications>[0];
type Setup = Awaited<ReturnType<typeof setup>>;

const SECRET = 'test-secret-that-is-long-enough-1234';
const ROOMY_MS = 10_000;
const OWNER = 'owner',
  A = 'a',
  B = 'b';
async function setup(t: TestContext, options: Partial<VoiceOptions> = {}) {
  const old = await fakeSpeechProvider(),
    more = await fakeSpeechProviders();
  const db = new DatabaseSync(':memory:');
  const keys = new ProviderKeys(db, SECRET),
    costs = new Costs(db),
    budgets = new CostBudgets(db);
  const voice = new Voice({
    db,
    keys,
    costs,
    budgets,
    periodStart: () => 0,
    endpoints: { ...old.endpoints, ...more.endpoints },
    probeTimeoutMs: ROOMY_MS,
    connectTimeoutMs: ROOMY_MS,
    ...options,
  });
  t.after(async () => {
    await old.close();
    await more.close();
  });
  const events = (account: string) => costs.events({ account, from: 0, to: Date.now() + 1 });
  const hits = (path: string) => more.calls.filter((call) => call.path === path);
  return { old, more, db, keys, costs, budgets, voice, events, hits };
}
const reject = (promise: Promise<unknown>, code: string, status?: number) =>
  assert.rejects(promise, (error: { code: string; message: string; status: number }) => {
    assert.equal(error.code, code, error.message);
    if (status) assert.equal(error.status, status);
    return true;
  });
async function enable(
  f: Setup,
  account: string,
  id: string,
  {
    key,
    config,
    token,
    kind,
  }: { key?: string; config?: Record<string, unknown>; token?: string; kind?: string } = {},
) {
  const spec = providerSpec(id)!;
  if (key) await f.voice.addKey(account, spec.credential!, key);
  if (spec.selfHosted)
    await f.voice.saveProvider(
      account,
      id,
      {
        baseUrl:
          id === 'kokoro'
            ? f.more.kokoroUrl
            : id === 'caramel'
              ? f.more.caramelUrl
              : f.more.whisperUrl,
        ...config,
      },
      token,
    );
  else if (config) await f.voice.saveProvider(account, id, config);
  return f.voice.configure(account, spec.kind === 'tts' ? { ttsEngine: id } : { sttProvider: id });
}
async function refusesBadAudio(f: Setup, answers: Response[]) {
  const paid = f.events(A).length;
  for (const [i, answer] of answers.entries()) {
    f.voice.fetchImpl = async () => answer;
    await assert.rejects(
      f.voice.speak(A, { text: `Unusable ${i}.` }),
      (error: { status: number }) => [413, 502].includes(error.status),
      `answer ${i}`,
    );
    assert.equal(f.events(A).length, paid, `answer ${i} is not recorded as usage`);
    assert.equal(f.voice.view(A).unknownHolds.length, i + 1, `answer ${i} may still be billed`);
  }
}
const sa = () => serviceAccount();

test('an older voice_settings table gains the new columns in place and keeps its rows', async (t) => {
  const db = new DatabaseSync(':memory:');
  db.exec(
    `CREATE TABLE voice_settings (account TEXT PRIMARY KEY, sttProvider TEXT NOT NULL, ttsEngine TEXT NOT NULL, voice TEXT NOT NULL, speed REAL NOT NULL, autoRead INTEGER NOT NULL, updated INTEGER NOT NULL)`,
  );
  db.prepare('INSERT INTO voice_settings VALUES (?,?,?,?,?,?,?)').run(
    A,
    'groq',
    'deepgram',
    'aura-2-orion-en',
    1.25,
    1,
    1,
  );
  const voice = new Voice({ db, keys: new ProviderKeys(db, SECRET), costs: new Costs(db) });
  assert.deepEqual(voice.settings(A), {
    sttProvider: 'groq',
    ttsEngine: 'deepgram',
    callEngine: 'call-auto',
    voice: 'aura-2-orion-en',
    speed: 1.25,
    autoRead: true,
    sttFallback: null,
    ttsFallback: null,
    callFallback: 'call-cascade',
    language: 'auto',
  });
  voice.configure(A, { language: 'zu' });
  assert.equal(voice.settings(A).language, 'zu');
});

test('every provider key is checked with the provider before it is saved, and a bad one stores nothing', async (t) => {
  const f = await setup(t);
  const cases: [string, string, string, string][] = [
    ['openai', OPENAI_KEY, 'sk-' + 'z'.repeat(40), '/openai/models'],
    ['gemini', GEMINI_KEY, 'AIza' + 'z'.repeat(35), '/gemini/v1beta/models'],
    ['elevenlabs', ELEVEN_KEY, 'sk_' + 'z'.repeat(36), '/elevenlabs/v1/models'],
    ['cartesia', CARTESIA_KEY, 'sk_car_' + 'z'.repeat(30), '/cartesia/voices'],
  ];
  for (const [credential, good, bad, path] of cases) {
    await reject(f.voice.addKey(A, credential, bad), 'bad_key');
    assert.equal(
      f.keys.keyId(A, credential),
      null,
      `${credential}: nothing stored for a refused key`,
    );
    const view = await f.voice.addKey(A, credential, ` ${good} `);
    assert.deepEqual(view.keys[credential], {
      connected: true,
      readable: true,
      last4: good.slice(-4),
    });
    const call = f.more.calls.filter((c) => c.path === path).at(-1);
    assert.ok(call, `${credential}: checked at ${path}`);
    assert.ok(!JSON.stringify(view).includes(good), 'the key never comes back');
  }
  const cartesia = f.more.calls.filter((c) => c.path === '/cartesia/voices').at(-1);
  assert.equal(cartesia!.headers['cartesia-version'], '2026-08-14');
  assert.equal(cartesia!.query.limit, '1');
  assert.equal(
    f.more.calls.filter((c) => c.path === '/gemini/v1beta/models').at(-1)!.headers[
      'x-goog-api-key'
    ],
    GEMINI_KEY,
    'Gemini keys go in x-goog-api-key, never the URL',
  );
  assert.ok(!f.more.calls.some((c) => JSON.stringify(c.query).includes(GEMINI_KEY)));
  await reject(f.voice.addKey(A, 'openai', 'gsk_' + 'z'.repeat(40)), 'voice_error');
  await reject(f.voice.addKey(A, 'cartesia', OPENAI_KEY), 'voice_error');
  await reject(f.voice.addKey(A, '__proto__', OPENAI_KEY), 'voice_error');
  await reject(f.voice.addKey(A, 'kokoro-tts', OPENAI_KEY), 'voice_error');
});

test('a Google service-account key must be a real key file, is verified by signing in, and its private key never leaves the server', async (t) => {
  const f = await setup(t);
  const account = f.more.account;
  for (const bad of [
    '',
    'not json',
    '{}',
    JSON.stringify({ type: 'authorized_user' }),
    JSON.stringify({
      type: 'service_account',
      client_email: 'x',
      private_key: 'y',
      project_id: 'Bad Project!',
    }),
  ]) {
    await reject(f.voice.addKey(A, 'google-cloud', bad), 'voice_error', 400);
  }
  await reject(f.voice.addKey(A, 'google-cloud', sa().json), 'bad_key');
  assert.equal(f.keys.keyId(A, 'google-cloud'), null);
  const view = await f.voice.addKey(A, 'google-cloud', account.json);
  assert.equal(view.keys['google-cloud']!.connected, true);
  assert.ok(!JSON.stringify(view).includes('PRIVATE KEY'));
  const grant = f.more.calls.filter((c) => c.path === '/google-oauth/token').at(-1);
  assert.equal(grant!.grant, 'urn:ietf:params:oauth:grant-type:jwt-bearer');
  assert.equal((grant!.claim as Claim).iss, JSON.parse(account.json).client_email);
  assert.equal((grant!.claim as Claim).scope, 'https://www.googleapis.com/auth/cloud-platform');
  assert.equal(
    (grant!.claim as Claim).aud,
    f.voice.endpoints['google-oauth'],
    'the token address is ours, not the file’s token_uri',
  );
});

test('OpenAI voices: the account’s key as a bearer, mp3 back, billed by character', async (t) => {
  const f = await setup(t);
  await enable(f, A, 'openai-tts', { key: OPENAI_KEY });
  const out = (await f.voice.speak(A, { text: 'Hello world.' })) as Audio;
  assert.deepEqual(out.bytes, MP3);
  assert.equal(out.type, 'audio/mpeg');
  assert.equal(out.provider, 'openai-tts');
  const call = f.hits('/openai/audio/speech')[0];
  assert.equal(call!.headers.authorization, `Bearer ${OPENAI_KEY}`);
  const [first] = f.events(A).filter((e) => e.quantity.characters === 12);
  assert.equal(first!.resource, 'openai-tts/marin');
  assert.equal(first!.amountMicros, 12 * 15);
  assert.equal(first!.meta.provider, 'openai-tts');
  await refusesBadAudio(f, [
    new Response('<p>Sign in</p>', { headers: { 'content-type': 'text/html' } }),
    new Response('', { headers: { 'content-type': 'audio/mpeg' } }),
    new Response(new Uint8Array(LIMITS.maxSpeakBytes + 1), {
      headers: { 'content-type': 'audio/mpeg' },
    }),
  ]);
});

test('Gemini TTS: the key in x-goog-api-key, WAV back, and Flash-Lite priced lower', async (t) => {
  const f = await setup(t);
  await enable(f, A, 'gemini-tts', { key: GEMINI_KEY });
  const out = (await f.voice.speak(A, { text: 'Sawubona.' })) as Audio;
  assert.equal(out.type, 'audio/wav');
  assert.equal(out.bytes.subarray(0, 4).toString(), 'RIFF');
  const call = f.hits('/gemini/v1beta/interactions')[0];
  assert.equal(call!.headers['x-goog-api-key'], GEMINI_KEY);
  await f.voice.saveProvider(A, 'gemini-tts', {
    model: 'gemini-3.8-flash-lite-tts',
    voice: 'Puck',
  });
  await f.voice.speak(A, { text: 'Hi.' });
  assert.equal(
    f.events(A).find((e) => e.quantity.characters === 3)!.amountMicros,
    Math.round(3 * 11),
    'Flash-Lite is priced lower',
  );
  const said = (data: unknown) =>
    Response.json({ steps: [{ content: [{ type: 'audio', mime_type: 'audio/wav', data }] }] });
  await refusesBadAudio(f, [
    Response.json({ steps: [] }),
    said(''),
    said('!!!!'),
    said(Buffer.alloc(LIMITS.maxSpeakBytes + 1).toString('base64')),
  ]);
});

test('Google Cloud TTS: signs in with the service account once, sends its bearer token, billed by character', async (t) => {
  const f = await setup(t);
  await enable(f, A, 'google-tts', { key: f.more.account.json });
  const before = f.more.calls.filter((c) => c.path === '/google-oauth/token').length;
  const out = (await f.voice.speak(A, { text: 'Hello.' })) as Audio;
  await f.voice.speak(A, { text: 'Hello again.' });
  assert.deepEqual(out.bytes, MP3);
  assert.equal(out.type, 'audio/mpeg');
  const calls = f.hits('/google-tts/v1/text:synthesize');
  assert.equal(calls[0]!.headers.authorization, 'Bearer ya29.fake-access-token');
  assert.ok(
    f.more.calls.filter((c) => c.path === '/google-oauth/token').length - before <= 1,
    'the access token is reused',
  );
  assert.equal(f.events(A).find((e) => e.quantity.characters === 6)!.amountMicros, 6 * 30);
});

test('ElevenLabs: the key in xi-api-key, billed by character, and a voice id cannot leave its path segment', async (t) => {
  const f = await setup(t);
  await enable(f, A, 'elevenlabs', { key: ELEVEN_KEY });
  await f.voice.speak(A, { text: 'Hi there.' });
  const call = f.more.calls.find((c) => c.path.startsWith('/elevenlabs/v1/text-to-speech/'));
  assert.equal(call!.headers['xi-api-key'], ELEVEN_KEY);
  assert.equal(f.events(A)[0]!.amountMicros, 9 * 40);
  await reject(f.voice.saveProvider(A, 'elevenlabs', { voiceId: '../../etc' }), 'voice_error');
});

test('Kokoro or any OpenAI-compatible server: its token as a bearer and never in the view, billed at zero', async (t) => {
  const f = await setup(t);
  await enable(f, A, 'kokoro', { token: LOCAL_TOKEN });
  const out = (await f.voice.speak(A, { text: 'Hello from my own machine.' })) as Audio;
  assert.deepEqual(out.bytes, MP3);
  const call = f.hits('/kokoro/v1/audio/speech')[0];
  assert.equal(call!.auth, LOCAL_TOKEN);
  const [event, ...rest] = f.events(A);
  assert.equal(rest.length, 0);
  assert.equal(event!.amountMicros, 0);
  assert.equal(event!.meta.provider, 'kokoro');
  assert.equal(event!.meta.free, true);
  assert.equal(event!.source, 'speech');
  assert.ok(!JSON.stringify(f.voice.view(A)).includes(LOCAL_TOKEN), 'the token never comes back');
});

test('Caramel-2 self-hosted server: sends voice, tone, model, and bearer token, billed at zero', async (t) => {
  const f = await setup(t);
  await enable(f, A, 'caramel', {
    token: LOCAL_TOKEN,
    config: { voice: 'caramel-2-male', tone: 'happy', model: 'caramel-2' },
  });
  f.voice.setBotVoice(A, 'bot-1', 'aura-2-thalia-en');
  const out = (await f.voice.speak(A, {
    botId: 'bot-1',
    text: 'Hello from Caramel on Hume.',
  })) as Audio;
  assert.deepEqual(out.bytes, MP3);
  const call = f.hits('/caramel/v1/audio/speech')[0];
  assert.equal(call!.auth, LOCAL_TOKEN);
  assert.deepEqual(call!.body, {
    model: 'caramel-2',
    voice: 'caramel-2-male',
    input: 'Hello from Caramel on Hume.',
    response_format: 'mp3',
    tone: 'happy',
  });
  const [event, ...rest] = f.events(A);
  assert.equal(rest.length, 0);
  assert.equal(event!.amountMicros, 0);
  assert.equal(event!.meta.provider, 'caramel');
  assert.equal(event!.meta.free, true);
  assert.ok(!JSON.stringify(f.voice.view(A)).includes(LOCAL_TOKEN), 'the token never comes back');
});

test('OpenAI gpt-transcribe: bearer auth, and billed on a size-based duration estimate', async (t) => {
  const f = await setup(t);
  await enable(f, A, 'openai-stt', { key: OPENAI_KEY });
  f.voice.configure(A, { language: 'zu' });
  const out = (await f.voice.transcribe(A, {
    bytes: WEBM,
    type: 'audio/webm;codecs=opus',
  })) as Heard;
  assert.equal(out.text, 'Sawubona, unjani.');
  assert.equal(out.provider, 'openai-stt');
  const call = f.hits('/openai/audio/transcriptions')[0];
  assert.equal(call!.headers.authorization, `Bearer ${OPENAI_KEY}`);
  const [event] = f.events(A);
  assert.equal(event!.meta.durationEstimated, true);
  assert.equal(event!.quantity.seconds, WEBM.length / 2000);
  assert.equal(event!.amountMicros, Math.round(Math.max(WEBM.length / 2000, 1) * 75));
});

test('Google Cloud Chirp: the project from the key file, the service-account bearer, billed on rounded-up duration', async (t) => {
  const f = await setup(t);
  await enable(f, A, 'google-stt', { key: f.more.account.json });
  f.voice.configure(A, { language: 'zu' });
  f.more.state.duration = 7.2;
  const out = (await f.voice.transcribe(A, { bytes: WEBM, type: 'audio/webm' })) as Heard;
  assert.equal(out.text, 'Sawubona unjani');
  assert.equal(out.seconds, 8);
  const call = f.hits(
    '/google-stt/v2/projects/botroom-test-project/locations/eu/recognizers/_:recognize',
  )[0];
  assert.ok(
    call,
    'the path carries the project from the key file, the region, and the implicit recognizer',
  );
  assert.equal(call!.headers.authorization, 'Bearer ya29.fake-access-token');
  assert.equal(f.events(A)[0]!.amountMicros, Math.round((8 * 0.016 * 1e6) / 60));
});

test('Deepgram Nova: the account’s key, billed on the duration in the metadata', async (t) => {
  const f = await setup(t);
  await enable(f, OWNER, 'deepgram-stt', { key: DG_A });
  f.old.state.stt.body = fake<typeof f.old.state.stt.body>({ text: 'Hello Nova', duration: 30 });
  const out = (await f.voice.transcribe(OWNER, {
    bytes: WEBM,
    type: 'audio/webm;codecs=opus',
  })) as Heard;
  assert.deepEqual([out.text, out.seconds, out.provider], ['Hello Nova', 30, 'deepgram-stt']);
  const call = f.old.calls.filter((c) => c.path === '/dg/v1/listen').at(-1);
  assert.equal(call!.auth, DG_A);
  assert.equal(f.events(OWNER)[0]!.amountMicros, Math.round((30 * 0.26 * 1e6) / 3600));
});

test('self-hosted Whisper: its token as a bearer, billed at zero', async (t) => {
  const f = await setup(t);
  await enable(f, A, 'whisper-local', {
    token: LOCAL_TOKEN,
    config: { model: 'Systran/faster-whisper-small' },
  });
  const out = (await f.voice.transcribe(A, { bytes: WEBM, type: 'audio/mp4' })) as Heard;
  assert.deepEqual(
    [out.text, out.seconds, out.provider],
    ['Sawubona, unjani.', 7.5, 'whisper-local'],
  );
  const call = f.hits('/whisper/v1/audio/transcriptions')[0];
  assert.equal(call!.auth, LOCAL_TOKEN);
  const event = f.events(A).at(-1);
  assert.equal(event!.amountMicros, 0);
  assert.equal(event!.meta.free, true);
  assert.equal(event!.resource, 'whisper-local/Systran/faster-whisper-small');
});

test('when the default fails the fallback is used; bad input never falls back; the error shown is the default’s', async (t) => {
  const f = await setup(t);
  await f.voice.addKey(A, 'groq', GROQ_A);
  await f.voice.addKey(A, 'openai', OPENAI_KEY);
  await enable(f, A, 'openai-stt');
  f.voice.configure(A, { sttFallback: 'groq' });
  f.more.state.fail['/openai/audio/transcriptions'] = 500;
  const out = (await f.voice.transcribe(A, { bytes: WEBM, type: 'audio/webm' })) as Heard;
  assert.equal(out.provider, 'groq', 'Groq answered after OpenAI failed');
  assert.deepEqual(
    f.events(A).map((e) => e.meta.provider),
    ['groq'],
    'only the provider that worked is billed',
  );
  f.old.state.stt.status = 500;
  await assert.rejects(
    f.voice.transcribe(A, { bytes: WEBM, type: 'audio/webm' }),
    (error: Error) => {
      assert.match(error.message, /OpenAI/);
      return true;
    },
  );
  const calls = f.more.calls.length + f.old.calls.length;
  await reject(f.voice.transcribe(A, { bytes: Buffer.alloc(10), type: 'audio/webm' }), 'too_short');
  assert.equal(
    f.more.calls.length + f.old.calls.length,
    calls,
    'bad input is refused before any provider, so no fallback',
  );
  await f.voice.addKey(A, 'gemini', GEMINI_KEY);
  await f.voice.addKey(A, 'elevenlabs', ELEVEN_KEY);
  f.voice.configure(A, { ttsEngine: 'gemini-tts', ttsFallback: 'elevenlabs' });
  f.more.state.fail['/gemini/v1beta/interactions'] = 429;
  assert.equal(
    ((await f.voice.speak(A, { text: 'Fallback please.' })) as Audio).provider,
    'elevenlabs',
  );
  f.more.state.fail['/gemini/v1beta/interactions'] = 200;
  assert.equal(
    ((await f.voice.speak(A, { text: 'Default works.' })) as Audio).provider,
    'gemini-tts',
  );
});

test('a stalled first voice gives way to the fallback in time, and every failure is kept', async (t) => {
  const f = await setup(t);
  await f.voice.addKey(A, 'gemini', GEMINI_KEY);
  await f.voice.addKey(A, 'elevenlabs', ELEVEN_KEY);
  f.voice.configure(A, { ttsEngine: 'gemini-tts', ttsFallback: 'elevenlabs' });
  const reach = f.voice.fetchImpl;
  let released = false;
  f.voice.fetchImpl = (input, init) =>
    String(input).includes('/v1beta/interactions')
      ? new Promise((_resolve, reject) => {
          init!.signal!.addEventListener('abort', () => {
            released = true;
            reject(init!.signal!.reason);
          });
        })
      : reach(input, init);
  const keepAlive = setTimeout(() => {}, ROOMY_MS);
  t.after(() => clearTimeout(keepAlive));
  const audio = (await f.voice.speak(A, {
    text: 'Fall back soon.',
    fallbackAfterMs: 50,
  })) as Audio;
  assert.equal(audio.provider, 'elevenlabs');
  assert.equal(released, true, 'the stalled request is cancelled');

  f.voice.fetchImpl = async (input, init) =>
    String(input).includes('/v1beta/interactions')
      ? new Promise((_resolve, reject) => {
          init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason));
        })
      : new Response('', { status: 429 });
  await assert.rejects(
    f.voice.speak(A, { text: 'Nothing answers.', fallbackAfterMs: 50 }),
    (error: VoiceError) => {
      assert.equal(error.code, 'timeout');
      assert.equal(error.failures.length, 2);
      assert.match(error.failures[0]!, /Gemini.*took too long/);
      assert.match(error.failures[1]!, /ElevenLabs.*rate limiting/);
      return true;
    },
  );
});

async function http(t: TestContext, options?: Partial<VoiceOptions>) {
  const f = await setup(t, options);
  const store = new Store(':memory:');
  const execution = new Execution(store.db);
  const voice = new Voice({
    db: store.db,
    keys: new ProviderKeys(store.db, SECRET),
    costs: new Costs(store.db),
    endpoints: f.voice.endpoints,
    probeTimeoutMs: ROOMY_MS,
    connectTimeoutMs: ROOMY_MS,
  });
  const runtime = fake<
    Omit<SettingsInput['runtime'], 'voice'> & { voice: Voice } & Record<
        'execution' | 'costs' | 'budgets' | 'models' | 'snapshot',
        unknown
      >
  >({
    store,
    execution,
    voice,
    costs: voice.costs,
    budgets: new CostBudgets(store.db),
    models: [],
    snapshot: async () => ({}),
  });
  t.after(() => {
    execution.close();
    store.close();
  });
  const privacy = new Privacy(store);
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
  const as = (who: string) => ({
    json: (path: string, body: unknown, extra = {}) =>
      call(who, path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...extra },
        body: JSON.stringify(body),
      }),
    get: (path: string) => call(who, path),
    raw: (path: string, body: BodyInit, type: string, extra = {}) =>
      call(who, path, { method: 'POST', headers: { 'content-type': type, ...extra }, body }),
  });
  return { ...f, as, voice, runtime };
}

test('the voice routes: provider list, set-up, Make default, Test with one provider, fallback to the browser, removal', async (t) => {
  const h = await http(t);
  const a = h.as('a'),
    b = h.as('b'),
    ctx = { 'x-botroom-context': 'ctx' };
  const view = (await (await a.get('/api/v1/voice')).json()).data;
  assert.equal(view.providers.length, 22);
  assert.ok(
    view.providers.every(
      (p: { setup: { steps: unknown[] }; privacy: { status: unknown }; price: unknown }) =>
        p.setup.steps.length && p.privacy.status && p.price,
    ),
  );
  assert.equal(
    (await a.json('/api/v1/voice/keys', { provider: 'openai', key: OPENAI_KEY })).status,
    200,
  );
  assert.equal(
    (
      await a.json('/api/v1/voice/providers', {
        provider: 'kokoro',
        config: { baseUrl: h.more.kokoroUrl, voice: 'af_bella' },
        token: LOCAL_TOKEN,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await a.json('/api/v1/voice/providers', {
        provider: 'kokoro',
        config: { baseUrl: h.more.kokoroUrl },
        extra: 1,
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await a.json('/api/v1/voice/providers', {
        provider: '__proto__',
        config: { baseUrl: h.more.kokoroUrl },
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await a.json('/api/v1/voice/providers', {
        provider: 'kokoro',
        config: { baseUrl: h.more.kokoroUrl },
        account: 'account:b',
      })
    ).status,
    400,
    'no field names another account',
  );
  assert.equal(
    (
      await a.json('/api/v1/voice/settings', {
        ttsEngine: 'kokoro',
        ttsFallback: 'openai-tts',
        sttProvider: 'openai-stt',
        language: 'zu',
      })
    ).status,
    200,
  );
  const test1 = await a.json(
    '/api/v1/voice/speak',
    { text: 'Test phrase.', provider: 'openai-tts' },
    ctx,
  );
  assert.equal(test1.status, 200);
  assert.equal(test1.headers.get('content-type'), 'audio/mpeg');
  assert.equal(test1.headers.get('x-botroom-voice'), 'openai-tts');
  assert.deepEqual(Buffer.from(await test1.arrayBuffer()), MP3);
  const plain = await a.json('/api/v1/voice/speak', { text: 'Default voice.' }, ctx);
  assert.equal(plain.headers.get('x-botroom-voice'), 'kokoro');
  h.more.state.offline = true;
  const fellBack = await a.json('/api/v1/voice/speak', { text: 'Offline now.' }, ctx);
  assert.equal(fellBack.headers.get('x-botroom-voice'), 'openai-tts', 'the fallback served it');
  assert.equal((await a.json('/api/v1/voice/settings', { ttsFallback: 'browser' })).status, 200);
  const browser = await a.json('/api/v1/voice/speak', { text: 'Offline, browser fallback.' }, ctx);
  assert.equal(browser.status, 200);
  assert.equal(browser.headers.get('content-type'), 'application/json');
  assert.equal((await browser.json()).data.browser, true);
  const testOffline = await a.json(
    '/api/v1/voice/speak',
    { text: 'Test kokoro.', provider: 'kokoro' },
    ctx,
  );
  assert.equal(
    testOffline.status,
    503,
    'a Test of one provider reports its failure instead of falling back',
  );
  assert.equal((await testOffline.json()).error.reason, 'provider_unreachable');
  const stt = await a.raw(
    '/api/v1/voice/transcribe?provider=openai-stt',
    WEBM,
    'audio/webm;codecs=opus',
    ctx,
  );
  assert.equal(stt.status, 200);
  assert.equal((await stt.json()).data.provider, 'openai-stt');
  assert.equal(
    (await a.raw('/api/v1/voice/transcribe?provider=nonsense', WEBM, 'audio/webm', ctx)).status,
    400,
  );
  assert.equal(
    (await b.get('/api/v1/voice').then((r) => r.json())).data.ttsEngine,
    'browser',
    'another account is untouched',
  );
  assert.ok(
    !JSON.stringify(await a.get('/api/v1/voice').then((r) => r.text())).includes(LOCAL_TOKEN),
  );
  assert.equal(
    (await a.json('/api/v1/voice/providers/remove', { provider: 'kokoro' })).status,
    200,
  );
  assert.equal((await a.get('/api/v1/voice').then((r) => r.json())).data.ttsEngine, 'browser');
  assert.equal((await a.json('/api/v1/voice/keys/remove', { provider: 'openai' })).status, 200);
  const after = (await a.get('/api/v1/voice').then((r) => r.json())).data;
  assert.deepEqual(
    [after.sttProvider, after.ttsFallback],
    ['groq', null],
    'removing the key moved the defaults back',
  );
});

test('caramel annotations reach caramel but are stripped when falling back to another TTS model', async (t) => {
  const h = await http(t);
  const a = h.as('a');
  const ctx = { 'x-botroom-context': 'ctx' };

  assert.equal(
    (await a.json('/api/v1/voice/keys', { provider: 'openai', key: OPENAI_KEY })).status,
    200,
  );
  assert.equal(
    (
      await a.json('/api/v1/voice/providers', {
        provider: 'caramel',
        config: { baseUrl: h.more.caramelUrl, voice: 'caramel-2-female', tone: 'normal' },
        token: LOCAL_TOKEN,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await a.json('/api/v1/voice/settings', {
        ttsEngine: 'caramel',
        ttsFallback: 'openai-tts',
      })
    ).status,
    200,
  );

  const annotatedText = 'Release v2.1.4 is live. <p:500>\n\nLatency is 140-160 ms.';
  const ok = await a.json('/api/v1/voice/speak', { text: annotatedText }, ctx);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('x-botroom-voice'), 'caramel');
  const caramelReq = h.hits('/caramel/v1/audio/speech').at(-1);
  assert.ok(caramelReq);
  const caramelBody = caramelReq.body as { input: string };
  assert.match(caramelBody.input, /<p:500>/);
  assert.match(caramelBody.input, /version 2 point 1 point 4/);
  assert.match(caramelBody.input, /140 to 160 milliseconds/);

  h.more.state.offline = true;
  const fallbackText = 'Second clip <p:500> with pause <p:200> tags.';
  const fallback = await a.json('/api/v1/voice/speak', { text: fallbackText }, ctx);
  assert.equal(fallback.status, 200);
  assert.equal(fallback.headers.get('x-botroom-voice'), 'openai-tts');
  const openaiReq = h.hits('/openai/audio/speech').at(-1);
  assert.ok(openaiReq);
  const openaiBody = openaiReq.body as { input: string };
  assert.ok(
    !openaiBody.input.includes('<p:'),
    'fallback TTS model must never receive Caramel pause annotations',
  );
  assert.equal(openaiBody.input, 'Second clip with pause tags.');
});

void sa;
