import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { decode, encode } from '@msgpack/msgpack';
import { WebSocket, WebSocketServer } from 'ws';
import { Costs } from '../../server/spend/index.ts';
import { ProviderKeys } from '../../server/vault/index.ts';
import type {
  RealtimeCallbacks,
  RealtimeSessionConfig,
} from '../../server/voice/realtime/protocol.ts';
import type { CreateRealtimeDriver } from '../../server/voice/realtime/relay.ts';
import {
  DEFAULT_TOOL_CALL_TIMEOUT_MS,
  buildVoiceSystemPrompt,
  buildVoiceToolPrompt,
  extractReplyAfterRun,
  liveTextFromDoc,
  resolveScheduledOpening,
} from '../../server/voice/realtime/call-context.ts';
import { buildOpenAiCompatibleSessionUpdate } from '../../server/voice/realtime/openai-session.ts';
import {
  extractPersonRefs,
  isWaitingOnPerson,
} from '../../server/voice/realtime/voice-work-filter.ts';
import {
  BOTROOM_ACT_TOOL,
  END_CALL_TOOL,
  briefingCheckIn,
  callSystemPrompt,
  openingPrompt,
  spokenOpening,
} from '../../server/voice/realtime/protocol.ts';
import {
  isVoiceCallRun,
  withVoiceCallSection,
} from '../../server/conversation/prompt/voice-call-context.ts';
import {
  createStreamingTtsPlayer,
  pickStreamingTtsBackend,
} from '../../server/voice/realtime/streaming-tts.ts';
import {
  RealtimeVoiceRelay,
  createFishDuplexDriver,
  createGeminiLiveDriver,
  createOpenAiCompatibleRealtimeDriver,
  fishLanguage,
  createStreamingCascadeDriver,
  Voice,
  extractSpokenClause,
  parsePcmSampleRate,
  pcm16ToWav,
  resamplePcm16,
  resolveCallEngineChain,
  stripWavHeaderIfPresent,
} from '../../server/voice/index.ts';

const SECRET = 'realtime-voice-test-secret-0123456789';
const ACCOUNT = 'owner';

test('PCM16 WAV wrapping, stripping, resampling, and spoken clause extraction', () => {
  const pcm = Buffer.alloc(320);
  for (let i = 0; i < 160; i += 1) pcm.writeInt16LE(i * 100 - 8000, i * 2);

  const wav = pcm16ToWav(pcm, 24_000, 1);
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wav.length, 44 + pcm.length);

  const stripped = stripWavHeaderIfPresent(wav);
  assert.ok(stripped);
  assert.equal(stripped.sampleRate, 24_000);
  assert.deepEqual(stripped.pcm, pcm);

  assert.equal(parsePcmSampleRate('audio/L16;codec=pcm;rate=24000'), 24_000);
  assert.equal(parsePcmSampleRate('audio/pcm;rate=16000'), 16_000);

  const up = resamplePcm16(pcm, 16_000, 24_000);
  assert.equal(up.length, 480);

  const first = extractSpokenClause('Sure thing, let me check your calendar right now.', true);
  assert.deepEqual(first, {
    chunk: 'Sure thing, let me check your calendar right now.',
    rest: '',
  });
  const earlyClause = extractSpokenClause(
    'I found three open slots on Thursday afternoon, and two more on Friday morning',
    true,
  );
  assert.ok(earlyClause);
  assert.equal(earlyClause.chunk, 'I found three open slots on Thursday afternoon,');
});

test('gemini-tts wraps raw audio/L16 PCM into a valid RIFF/WAV response', async (t) => {
  const rawPcm = Buffer.alloc(640, 0x12);
  const server = http.createServer((req, res) => {
    if (req.url?.includes('/v1beta/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ models: [] }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        steps: [
          {
            content: [
              {
                mime_type: 'audio/L16;codec=pcm;rate=24000',
                data: rawPcm.toString('base64'),
              },
            ],
          },
        ],
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const port = (server.address() as { port: number }).port;

  const db = new DatabaseSync(':memory:');
  const voice = new Voice({
    db,
    keys: new ProviderKeys(db, SECRET),
    costs: new Costs(db),
    endpoints: { gemini: `http://127.0.0.1:${port}` },
  });

  await voice.addKey(ACCOUNT, 'gemini', 'AIzaSyTestGeminiKey1234567890abcd');
  voice.configure(ACCOUNT, { ttsEngine: 'gemini-tts' });
  const spoken = await voice.speak(ACCOUNT, { text: 'Hello BK, testing Gemini WAV header.' });
  assert.ok('bytes' in spoken);
  assert.equal(spoken.type, 'audio/wav');
  assert.equal(spoken.bytes.toString('ascii', 0, 4), 'RIFF');
  assert.equal(spoken.bytes.length, 44 + rawPcm.length);
});

test('callEngine settings, xai key registration, and resolveCallEngineChain priority', async (t) => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ data: [] }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const port = (server.address() as { port: number }).port;

  const db = new DatabaseSync(':memory:');
  const voice = new Voice({
    db,
    keys: new ProviderKeys(db, SECRET),
    costs: new Costs(db),
    endpoints: {
      gemini: `http://127.0.0.1:${port}`,
      openai: `http://127.0.0.1:${port}`,
      xai: `http://127.0.0.1:${port}`,
      fish: `http://127.0.0.1:${port}`,
    },
  });

  assert.deepEqual(
    resolveCallEngineChain(voice, ACCOUNT).map((c) => c.engine),
    ['call-cascade'],
  );

  await voice.addKey(ACCOUNT, 'gemini', 'AIzaSyTestGeminiKey1234567890abcd');
  await voice.addKey(ACCOUNT, 'xai', 'xai-testKey1234567890abcdefghij');
  assert.deepEqual(
    resolveCallEngineChain(voice, ACCOUNT).map((c) => c.engine),
    ['gemini-live', 'grok-voice', 'call-cascade'],
  );

  await voice.saveProvider(ACCOUNT, 'grok-voice', { model: 'grok-voice-3.0', voice: 'rex' });
  voice.configure(ACCOUNT, { callEngine: 'grok-voice', callFallback: 'gemini-live' });
  const chosen = resolveCallEngineChain(voice, ACCOUNT);
  assert.equal(chosen[0]!.engine, 'grok-voice');
  assert.equal(chosen[0]!.model, 'grok-voice-3.0');
  assert.equal(chosen[0]!.voice, 'rex');
  assert.equal(chosen[1]!.engine, 'gemini-live');
  assert.equal(chosen[2]!.engine, 'call-cascade');

  await voice.addKey(ACCOUNT, 'openai', 'sk-testOpenAiKey1234567890abcdef');
  await voice.addKey(ACCOUNT, 'fish', 'fish-testKey1234567890abcdefghij');
  voice.configure(ACCOUNT, { callEngine: 'call-auto' });
  assert.deepEqual(
    resolveCallEngineChain(voice, ACCOUNT).map((c) => c.engine),
    ['openai-live', 'gemini-live', 'grok-voice', 'fish-realtime', 'fish-live', 'call-cascade'],
  );
  voice.configure(ACCOUNT, { callEngine: 'fish-realtime' });
  const fishRealtime = resolveCallEngineChain(voice, ACCOUNT)[0]!;
  assert.equal(fishRealtime.model, 'realtime-1-mini');
  assert.equal(fishRealtime.voice, '2321552f1b0d4120b89e59a108bfa9d7');
  voice.configure(ACCOUNT, { callEngine: 'fish-live' });
  const fish = resolveCallEngineChain(voice, ACCOUNT)[0]!;
  assert.equal(fish.model, 'live-3');
  assert.equal(fish.voice, '1c8ce946e6c847e6a3b32a88cce2a1e4');
});

test('RealtimeVoiceRelay connects over WebSocket and completes session.ready + control flow', async (t) => {
  const db = new DatabaseSync(':memory:');
  const voice = new Voice({
    db,
    keys: new ProviderKeys(db, SECRET),
    costs: new Costs(db),
  });
  voice.configure(ACCOUNT, { callEngine: 'call-cascade' });

  const relay = new RealtimeVoiceRelay({
    voice,
    startVoiceCallChat: async () => 'call-chat-1',
    store: {
      chat: (id) => (id === 'chat-1' ? { id: 'chat-1', botId: 'bot-1', title: 'PA' } : undefined),
      bot: (id) =>
        id === 'bot-1' ? { id: 'bot-1', name: 'PA', instructions: 'Be helpful.' } : undefined,
    },
    transcript: async () => ({ entries: [] }),
    monitor: async () => ({ docs: {}, entries: [] }),
    submit: async () => ({ id: 'run-1', wait: async () => ({ status: 'done' }) }),
  });

  const server = http.createServer();
  server.on('upgrade', (req, socket, head) => {
    relay.connect(req, socket, head, {
      account: ACCOUNT,
      context: 'ctx-1',
      chatId: 'chat-1',
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    relay.close();
    server.close();
  });
  const port = (server.address() as { port: number }).port;

  const events: Array<Record<string, unknown>> = [];
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/v1/voice/realtime/ws?chatId=chat-1`);
  await new Promise<void>((resolve, reject) => {
    ws.on('message', (raw, isBinary) => {
      if (isBinary) return;
      const msg = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
      events.push(msg);
      if (msg.type === 'session.ready') resolve();
    });
    ws.on('error', reject);
  });

  const ready = events.find((e) => e.type === 'session.ready');
  assert.ok(ready);
  assert.equal(ready.engine, 'call-cascade');
  assert.equal(ready.inputSampleRate, 16_000);
  assert.equal(ready.outputSampleRate, 24_000);

  ws.send(JSON.stringify({ type: 'barge_in' }));
  ws.send(JSON.stringify({ type: 'end' }));
  await new Promise<void>((resolve) => {
    ws.on('close', () => resolve());
  });
});

async function fakeCall(
  t: test.TestContext,
  createDriver: CreateRealtimeDriver,
  overrides: {
    calls?: import('../../server/voice/realtime/call-context.ts').RealtimeVoiceRuntime['calls'];
    submit?: () => Promise<{ id: string; wait: () => Promise<unknown> }>;
    monitor?: () => Promise<{ docs: Record<string, unknown> }>;
  } = {},
) {
  const db = new DatabaseSync(':memory:');
  const voice = new Voice({ db, keys: new ProviderKeys(db, SECRET), costs: new Costs(db) });
  voice.configure(ACCOUNT, { callEngine: 'call-cascade' });
  const relay = new RealtimeVoiceRelay(
    {
      voice,
      startVoiceCallChat: async () => 'call-chat-1',
      store: {
        chat: (id) => (id === 'chat-1' ? { id: 'chat-1', botId: 'bot-1', title: 'PA' } : undefined),
        bot: (id) =>
          id === 'bot-1'
            ? { id: 'bot-1', name: 'PA', instructions: 'Be helpful.' }
            : { id, name: 'Intruder', instructions: 'Leak things.' },
      },
      transcript: async () => ({ entries: [] }),
      calls: overrides.calls,
      monitor: overrides.monitor ?? (async () => ({ docs: {} })),
      submit: overrides.submit ?? (async () => ({ id: 'run-1', wait: async () => ({}) })),
    },
    { createDriver },
  );
  const server = http.createServer();
  server.on('upgrade', (req, socket, head) => {
    relay.connect(req, socket, head, { account: ACCOUNT, context: 'ctx-1', chatId: 'chat-1' });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    relay.close();
    server.close();
  });
  const port = (server.address() as { port: number }).port;
  const ws = new WebSocket(
    `ws://127.0.0.1:${port}/api/v1/voice/realtime/ws?chatId=chat-1&botId=bot-2`,
  );
  await new Promise<void>((resolve, reject) => {
    ws.on('open', () => resolve());
    ws.on('error', reject);
  });
  return ws;
}

const gate = () => {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
};

const until = async (check: () => boolean) => {
  for (let tries = 0; !check() && tries < 100; tries++)
    await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(check());
};

test('speech said while the engine connects reaches it in order, and the bot comes from the chat', async (t) => {
  const connecting = gate();
  const heard: string[] = [];
  let config: RealtimeSessionConfig | null = null;
  const ws = await fakeCall(t, (_resolved, cfg) => {
    config = cfg;
    return {
      connect: () => connecting.opened,
      sendAudio: (pcm) => heard.push(pcm.toString('utf8')),
      commit: () => {},
      bargeIn: () => {},
      close: () => {},
    };
  });
  ws.send(JSON.stringify({ type: 'hello', inputSampleRate: 16_000 }));
  for (const word of ['book', 'the', 'dentist']) ws.send(Buffer.from(word), { binary: true });
  await until(() => config !== null);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(heard, [], 'nothing reaches an engine that is not connected');
  connecting.open();
  await until(() => heard.length === 3);
  ws.send(Buffer.from('tuesday'), { binary: true });
  await until(() => heard.length === 4);
  assert.deepEqual(heard, ['book', 'the', 'dentist', 'tuesday']);
  assert.equal(config!.botName, 'PA', 'a botId in the address never picks another bot');
  assert.doesNotMatch(config!.systemPrompt, /Intruder|Leak things/);
  ws.close();
});

test('hanging up stops following a bot action the call started', async (t) => {
  let callbacks!: RealtimeCallbacks;
  let polls = 0;
  const ws = await fakeCall(
    t,
    (_resolved, _cfg, cb) => {
      callbacks = cb;
      return {
        connect: async () => {},
        sendAudio: () => {},
        commit: () => {},
        bargeIn: () => {},
        close: () => {},
      };
    },
    {
      submit: async () => ({ id: 'run-1', wait: () => new Promise<unknown>(() => {}) }),
      monitor: async () => {
        polls += 1;
        return { docs: {} };
      },
    },
  );
  await until(() => callbacks !== undefined);
  void callbacks.onToolCall({ id: 'call-1', name: 'botroom_act', request: 'Check my calendar' });
  await until(() => polls >= 2);
  ws.close();
  await new Promise((resolve) => setTimeout(resolve, 100));
  const after = polls;
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal(polls, after, 'no polling once the call has ended');
});

test('an engine that connects after the person hung up is closed at once', async (t) => {
  const connecting = gate();
  let closedEngine = false;
  const ws = await fakeCall(t, () => ({
    connect: () => connecting.opened,
    sendAudio: () => {},
    commit: () => {},
    bargeIn: () => {},
    close: () => {
      closedEngine = true;
    },
  }));
  await new Promise((resolve) => setTimeout(resolve, 50));
  ws.send(JSON.stringify({ type: 'end' }));
  await new Promise((resolve) => ws.on('close', resolve));
  closedEngine = false;
  connecting.open();
  await until(() => closedEngine);
});

test('Gemini greets once and accepts microphone audio before and after setup', async (t) => {
  const upstream = new WebSocketServer({ noServer: true });
  const server = http.createServer();
  t.after(() => server.close());
  t.after(() => upstream.close());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const inputs: { text?: string; audio?: { data: string; mimeType: string } }[] = [];
  const replies: Buffer[] = [];
  const setup = gate();
  server.on('upgrade', (req, connection, head) => {
    upstream.handleUpgrade(req, connection, head, (socket) => {
      socket.on('message', async (data) => {
        const message = JSON.parse(data.toString());
        if (message.setup) {
          await setup.opened;
          socket.send('{"setupComplete":{}}');
          socket.send('{"setupComplete":{}}');
          return;
        }
        inputs.push(message.realtimeInput);
        const audio = message.realtimeInput.audio?.data ?? Buffer.from('hello').toString('base64');
        socket.send(
          JSON.stringify({
            serverContent: {
              modelTurn: { parts: [{ inlineData: { data: audio } }] },
              turnComplete: true,
            },
          }),
        );
      });
    });
  });
  const ws = await fakeCall(t, (_, cfg, callbacks) =>
    createGeminiLiveDriver(
      { ...cfg, apiKey: 'test' },
      callbacks,
      () => new WebSocket(`ws://127.0.0.1:${port}`),
    ),
  );
  ws.on('message', (data, binary) => {
    if (binary) replies.push(Buffer.from(data as Buffer));
  });
  const early = Buffer.from([1, 2, 3, 4]);
  const later = Buffer.from([5, 6, 7, 8]);
  ws.send(early);
  setup.open();
  await until(() => replies.length >= 2);
  ws.send(later);
  await until(() => replies.length >= 3);
  assert.match(inputs[0]?.text ?? '', /greeting/i);
  assert.deepEqual(
    inputs.slice(1),
    [early, later].map((pcm) => ({
      audio: { mimeType: 'audio/pcm;rate=16000', data: pcm.toString('base64') },
    })),
  );
  assert.deepEqual(replies, [Buffer.from('hello'), early, later]);
  ws.close();
});

for (const opening of [
  undefined,
  'Which route should I book? The last train leaves in five minutes.',
]) {
  test(
    opening
      ? 'the first speech on a bot call gives the request and consequence'
      : 'the streaming call greets in the bot voice without submitting a user turn',
    async (t) => {
      const db = new DatabaseSync(':memory:');
      const voice = new Voice({ db, keys: new ProviderKeys(db, SECRET), costs: new Costs(db) });
      const pcm = Buffer.alloc(320, 7);
      const words: string[] = [];
      const playback = gate();
      t.mock.method(voice, 'speak', async (_account: string, input: { text: string }) => {
        words.push(input.text);
        await playback.opened;
        return { bytes: pcm16ToWav(pcm) };
      });
      let received = false;
      const ws = await fakeCall(
        t,
        (_, config, callbacks, runTurn) =>
          createStreamingCascadeDriver({ voice, account: ACCOUNT, config, callbacks, runTurn }),
        {
          calls: {
            active: () =>
              opening
                ? {
                    chatId: 'chat-1',
                    botId: 'bot-1',
                    status: 'answered',
                    trigger: 'urgent',
                    reason: opening,
                  }
                : null,
          },
          submit: async () => assert.fail('a greeting must not create a run'),
        },
      );
      ws.on('message', (data, binary) => {
        if (binary && pcm.equals(data as Buffer)) received = true;
      });
      await until(() => words.length > 0);
      assert.deepEqual(words, [opening ?? 'Hey, what can I do for you?']);
      playback.open();
      await until(() => received);
      ws.close();
    },
  );
}

test('an answered call opens with its request and urgency only in that account and chat', async (t) => {
  const reason = 'Which train should I book? The last seats expire in five minutes.';
  for (const [chatId, status, trigger, expected] of [
    ['chat-1', 'answered', 'urgent', reason],
    ['elsewhere', 'answered', 'urgent', undefined],
    ['chat-1', 'ended', 'urgent', undefined],
    ['chat-1', 'answered', 'user_call', undefined],
  ] as const) {
    let seen: RealtimeSessionConfig | undefined;
    const ws = await fakeCall(
      t,
      (_, config, callbacks) => {
        seen = config;
        return {
          connect: async () =>
            callbacks.onReady({
              engine: config.engine,
              model: config.model,
              voice: config.voice,
              inputSampleRate: 16000,
              outputSampleRate: 24000,
            }),
          sendAudio() {},
          commit() {},
          bargeIn() {},
          close() {},
        };
      },
      {
        calls: {
          active(account) {
            assert.equal(account, ACCOUNT);
            return { chatId, status, trigger, botId: 'bot-1', reason };
          },
        },
      },
    );
    await until(() => !!seen);
    assert.equal(seen?.opening, expected);
    assert.equal(seen?.systemPrompt.includes(reason), !!expected);
    ws.close();
  }
});

test('fishLanguage speaks the account language or falls back to English', () => {
  assert.equal(fishLanguage('en'), 'en');
  assert.equal(fishLanguage('en-ZA'), 'en');
  assert.equal(fishLanguage('zu'), 'en');
  assert.equal(fishLanguage('pt-BR'), 'pt');
  assert.equal(fishLanguage('auto'), 'en');
  assert.equal(fishLanguage(''), 'en');
});

test('Fish Audio duplex negotiates one session, speaks the bot answer, plays its audio and barges in', async (t) => {
  const upstream = new WebSocketServer({ noServer: true });
  const server = http.createServer();
  t.after(() => server.close());
  t.after(() => upstream.close());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;

  const starts: Record<string, unknown>[] = [];
  const audioFrames: Buffer[] = [];
  const texts: Record<string, unknown>[] = [];
  const cancels: Record<string, unknown>[] = [];
  let upstreamSocket: WebSocket | null = null;

  server.on('upgrade', (_req, connection, head) => {
    upstream.handleUpgrade(_req, connection, head, (socket) => {
      upstreamSocket = socket;
      socket.on('message', (data) => {
        const msg = decode(Buffer.from(data as Buffer)) as Record<string, unknown>;
        if (msg.type === 'session.start') {
          starts.push(msg);
          socket.send(
            Buffer.from(
              encode({
                seq: 0,
                type: 'session.started',
                session_id: 'session-1',
                limits: { max_session_s: 1800 },
                text_rules: { numbers: 'spoken', ack_in_t: false },
                audio: { encoding: 'pcm_s16le', sample_rate: 16000, output_sample_rate: 24000 },
                noise_cancellation: { on: true, delay_ms: 28 },
              }),
            ),
          );
          return;
        }
        if (msg.type === 'audio') {
          audioFrames.push(Buffer.from(msg.data as Uint8Array));
          return;
        }
        if (msg.type === 'reply.text') {
          texts.push(msg);
          return;
        }
        if (msg.type === 'reply.cancel') cancels.push(msg);
      });
    });
  });

  const phases: string[] = [];
  const assistant: Array<[string, boolean]> = [];
  const user: Array<[string, boolean]> = [];
  const audioOut: Buffer[] = [];
  const errors: string[] = [];
  let cleared = 0;
  let done = 0;
  let ready: Record<string, unknown> | null = null;
  let aborted = 0;

  const callbacks: RealtimeCallbacks = {
    onReady: (info) => {
      ready = info;
    },
    onPhase: (phase) => phases.push(phase),
    onAudioOut: (pcm) => audioOut.push(pcm),
    onAudioClear: () => {
      cleared += 1;
    },
    onAudioDone: () => {
      done += 1;
    },
    onUserTranscript: (text, final) => user.push([text, final]),
    onAssistantTranscript: (text, final) => assistant.push([text, final]),
    onToolStatus: () => {},
    onToolCall: async () => '',
    onError: (message) => errors.push(message),
  };

  const config: RealtimeSessionConfig = {
    engine: 'fish-live',
    model: 'live-3',
    voice: '1c8ce946e6c847e6a3b32a88cce2a1e4',
    botName: 'Butler',
    systemPrompt: 'Be helpful.',
    language: 'zu',
    apiKey: 'fish-test',
    providerConfig: {},
  };

  const driver = createFishDuplexDriver(
    config,
    callbacks,
    async (text, onDelta, signal) => {
      if (text === 'stop that') {
        await new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            aborted += 1;
            reject(new Error('aborted'));
          });
        });
      }
      onDelta('You have two meetings');
      await new Promise((resolve) => setTimeout(resolve, 5));
      return `You have two meetings, about ${text.length} words in.`;
    },
    () => new WebSocket(`ws://127.0.0.1:${port}`),
  );
  t.after(() => driver.close());

  await driver.connect();
  assert.deepEqual(starts[0]?.voice, { reference_id: '1c8ce946e6c847e6a3b32a88cce2a1e4' });
  assert.equal(starts[0]?.language, 'en');
  assert.deepEqual(starts[0]?.audio, {
    encoding: 'pcm_s16le',
    sample_rate: 16000,
    output_sample_rate: 24000,
    noise_cancellation: false,
  });
  assert.deepEqual(starts[0]?.turns, { eager: false, interim: true });
  assert.equal((ready as unknown as { engine: string }).engine, 'fish-live');
  assert.equal((ready as unknown as { outputSampleRate: number }).outputSampleRate, 24000);

  await until(() => texts.length >= 2);
  assert.equal(texts[0]?.text, 'Hey, what can I do for you?');
  assert.equal(texts[1]?.last, true);
  assert.deepEqual(assistant[0], ['Hey, what can I do for you?', true]);

  driver.sendAudio(Buffer.alloc(600, 7));
  await until(() => audioFrames.some((frame) => frame.length === 640 && frame[0] === 7));
  assert.ok(audioFrames.every((frame) => frame.length === 640));
  const carried = audioFrames.find((frame) => frame[0] === 7)!;
  assert.equal(
    carried.subarray(0, 600).every((byte) => byte === 7),
    true,
  );
  assert.equal(
    carried.subarray(600).every((byte) => byte === 0),
    true,
  );

  upstreamSocket!.send(
    Buffer.from(
      encode({
        seq: 4,
        type: 'turn.interim',
        turn_id: 't1',
        text: 'what is on my',
      }),
    ),
  );
  upstreamSocket!.send(
    Buffer.from(
      encode({
        seq: 5,
        type: 'turn.committed',
        turn_id: 't1',
        text: 'what is on my calendar',
        language: 'en',
        kind: 'turn',
        agent: { state: 'idle', heard_text: '', basis: 'aligned' },
      }),
    ),
  );

  await until(() => texts.some((frame) => frame.last === true && frame.reply_id === 'r-t1'));
  const turnTexts = texts.filter((frame) => frame.reply_id === 'r-t1');
  assert.equal(turnTexts[0]?.for, 't1');
  assert.match(String(turnTexts[0]?.text), /You have two meetings/);
  assert.equal(turnTexts.at(-1)?.last, true);
  assert.deepEqual(user, [
    ['what is on my', false],
    ['what is on my calendar', true],
  ]);
  assert.ok(phases.includes('thinking'));

  upstreamSocket!.send(
    Buffer.from(encode({ seq: 6, type: 'reply.started', reply_id: 'r-t1', at_ms: 0 })),
  );
  upstreamSocket!.send(
    Buffer.from(encode({ seq: 7, type: 'audio', data: Buffer.from([1, 2, 3, 4]) })),
  );
  upstreamSocket!.send(
    Buffer.from(
      encode({
        seq: 8,
        type: 'reply.done',
        reply_id: 'r-t1',
        status: 'completed',
        heard_text: 'You have two meetings.',
        unheard_text: '',
        heard_chars: 24,
        basis: 'aligned',
      }),
    ),
  );

  await until(() => assistant.some(([text, final]) => final && text === 'You have two meetings.'));
  await until(() => done === 1);
  assert.deepEqual(audioOut[0], Buffer.from([1, 2, 3, 4]));
  assert.ok(phases.includes('speaking'));
  assert.equal(phases.at(-1), 'listening');

  upstreamSocket!.send(
    Buffer.from(
      encode({
        seq: 9,
        type: 'turn.committed',
        turn_id: 't2',
        text: 'stop that',
        language: 'en',
        kind: 'turn',
        agent: { state: 'idle', heard_text: '', basis: 'aligned' },
      }),
    ),
  );
  await until(() => user.some(([text, final]) => final && text === 'stop that'));
  assert.equal(
    texts.some((frame) => frame.reply_id === 'r-t2'),
    false,
  );
  driver.bargeIn();
  await until(() => aborted === 1);
  await until(() => cancels.length > 0);
  assert.deepEqual(cancels.at(-1), { type: 'reply.cancel', reply_id: 'r-t2' });
  assert.ok(cleared >= 1);

  upstreamSocket!.send(
    Buffer.from(
      encode({
        seq: 10,
        type: 'turn.committed',
        turn_id: 't3',
        text: 'stop that',
        language: 'en',
        kind: 'turn',
        agent: { state: 'idle', heard_text: '', basis: 'aligned' },
      }),
    ),
  );
  await until(() => user.filter(([text, final]) => final && text === 'stop that').length === 2);
  upstreamSocket!.send(
    Buffer.from(
      encode({
        seq: 11,
        type: 'reply.interrupted',
        reply_id: 'r-t3',
        by: 'caller',
        heard_text: '',
        basis: 'aligned',
        final: false,
      }),
    ),
  );
  await until(() => aborted === 2);
  assert.ok(cleared >= 2);
  assert.deepEqual(errors, []);
  driver.close();
});

test('liveTextFromDoc reads pi.live generation text and extractReplyAfterRun matches Pi byTaskId', () => {
  assert.equal(
    liveTextFromDoc({
      generation: {
        message: {
          content: [
            { type: 'thinking', thinking: 'internal thoughts' },
            { type: 'text', text: 'Hi BK, I am here.' },
          ],
        },
      },
    }),
    'Hi BK, I am here.',
  );

  const entries = [
    {
      id: 89271,
      kind: 'botroom.input',
      data: { runId: 'uuid-run-1' },
      model: [{ role: 'user', content: 'Hello?' }],
    },
    {
      id: 89275,
      kind: 'pi.assistant',
      byTaskId: 89273,
      model: [
        {
          role: 'assistant',
          stopReason: 'toolUse',
          content: [{ type: 'text', text: 'Checking your calendar.' }],
        },
      ],
    },
    {
      id: 89276,
      kind: 'pi.assistant',
      byTaskId: 89273,
      model: [
        {
          role: 'assistant',
          stopReason: 'stop',
          content: [
            { type: 'thinking', thinking: 'private reasoning' },
            { type: 'text', text: 'You have two meetings today.' },
          ],
        },
      ],
    },
  ];
  assert.equal(extractReplyAfterRun(entries, 89273), 'You have two meetings today.');
  assert.equal(extractReplyAfterRun(entries, 'uuid-run-1'), 'You have two meetings today.');
});

test('extractReplyAfterRun finds the final answer in a later generation after tool calls', () => {
  const entries = [
    {
      id: 1,
      kind: 'botroom.input',
      data: { runId: 'earlier' },
      model: [{ role: 'user', content: 'Hi' }],
    },
    {
      id: 2,
      kind: 'pi.assistant',
      byTaskId: 2,
      model: [{ role: 'assistant', stopReason: 'stop', content: 'Hello.' }],
    },
    {
      id: 3,
      kind: 'botroom.input',
      data: { runId: 'uuid-run-2' },
      model: [{ role: 'user', content: 'What matters today?' }],
    },
    {
      id: 5,
      kind: 'pi.assistant',
      byTaskId: 4,
      model: [
        {
          role: 'assistant',
          stopReason: 'toolUse',
          content: [
            { type: 'thinking', thinking: 'check the calendar' },
            { type: 'toolCall', id: 'call-1', name: 'calendar_read', arguments: {} },
          ],
        },
      ],
    },
    {
      id: 7,
      kind: 'pi.tool-result',
      byTaskId: 6,
      model: [{ role: 'toolResult', content: [{ type: 'text', text: '{"items":[]}' }] }],
    },
    {
      id: 9,
      kind: 'pi.assistant',
      byTaskId: 8,
      model: [
        {
          role: 'assistant',
          stopReason: 'stop',
          content: [{ type: 'text', text: 'Your calendar is clear.' }],
        },
      ],
    },
  ];
  assert.equal(extractReplyAfterRun(entries, 4), 'Your calendar is clear.');
  assert.equal(extractReplyAfterRun(entries, 'uuid-run-2'), 'Your calendar is clear.');
  assert.equal(extractReplyAfterRun(entries, 99), '');
});

test('RealtimeVoiceRelay with fish-live extracts numeric byTaskId reply and skips duplicate transcript writes', async (t) => {
  const keyCheck = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ items: [] }));
  });
  await new Promise<void>((resolve) => keyCheck.listen(0, '127.0.0.1', resolve));
  t.after(() => keyCheck.close());
  const keyPort = (keyCheck.address() as { port: number }).port;

  const db = new DatabaseSync(':memory:');
  const voice = new Voice({
    db,
    keys: new ProviderKeys(db, SECRET),
    costs: new Costs(db),
    endpoints: { fish: `http://127.0.0.1:${keyPort}` },
  });
  await voice.addKey(ACCOUNT, 'fish', 'fish-testKey1234567890abcdefghij');
  voice.configure(ACCOUNT, { callEngine: 'fish-live' });

  const appended: Array<[string, string, string]> = [];
  let submittedPrompt = '';
  let returnedAnswer = '';
  let liveStage = 0;

  const relay = new RealtimeVoiceRelay(
    {
      voice,
      startVoiceCallChat: async () => 'call-chat-1',
      store: {
        chat: (id) => (id === 'chat-1' ? { id: 'chat-1', botId: 'bot-1', title: 'PA' } : undefined),
        bot: (id) =>
          id === 'bot-1' ? { id: 'bot-1', name: 'PA', instructions: 'Be brief.' } : undefined,
      },
      transcript: async () => ({
        entries: [
          {
            id: 100,
            kind: 'botroom.input',
            data: { runId: 'uuid-run-abc' },
            model: [{ role: 'user', content: 'Hello?' }],
          },
          {
            id: 101,
            kind: 'pi.assistant',
            byTaskId: 89273,
            model: [
              {
                role: 'assistant',
                stopReason: 'stop',
                content: [{ type: 'text', text: 'Hi BK, PA is here.' }],
              },
            ],
          },
        ],
      }),
      submit: async (_chatId, content) => {
        submittedPrompt = content;
        liveStage = 1;
        return {
          id: 89273,
          wait: async () => {
            await new Promise((resolve) => setTimeout(resolve, 160));
            return { status: 'completed' };
          },
        };
      },
      monitor: async () => ({
        docs:
          liveStage > 0
            ? {
                'pi.live': {
                  generation: {
                    message: {
                      content: [{ type: 'text', text: 'Hi BK,' }],
                    },
                  },
                },
              }
            : {},
      }),
      appendVoiceTranscript: async (_chatId, role, text, engine) => {
        appended.push([role, text, engine]);
      },
    },
    {
      createDriver: (_resolved, _cfg, callbacks, runTurn) => ({
        async connect() {
          callbacks.onReady({
            engine: 'fish-live',
            model: 'live-3',
            voice: '1c8ce946e6c847e6a3b32a88cce2a1e4',
            inputSampleRate: 16_000,
            outputSampleRate: 24_000,
          });
          callbacks.onUserTranscript('Hello?', true);
          const deltas: string[] = [];
          returnedAnswer = await runTurn(
            'Hello?',
            (full) => deltas.push(full),
            new AbortController().signal,
          );
          callbacks.onAssistantTranscript(returnedAnswer, true);
        },
        sendAudio() {},
        commit() {},
        bargeIn() {},
        close() {},
      }),
    },
  );

  const server = http.createServer();
  server.on('upgrade', (req, socket, head) => {
    relay.connect(req, socket, head, {
      account: ACCOUNT,
      context: 'ctx-fish-live',
      chatId: 'chat-1',
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    relay.close();
    server.close();
  });
  const port = (server.address() as { port: number }).port;

  const client = new WebSocket(`ws://127.0.0.1:${port}`);
  t.after(() => client.close());
  const events: Array<Record<string, unknown>> = [];
  client.on('message', (data, isBinary) => {
    if (!isBinary) events.push(JSON.parse(data.toString('utf8')) as Record<string, unknown>);
  });
  await new Promise<void>((resolve) => client.on('open', () => resolve()));

  await until(() =>
    events.some((event) => event.type === 'transcript.assistant' && event.final === true),
  );
  assert.equal(submittedPrompt, 'Hello?');
  assert.equal(returnedAnswer, 'Hi BK, PA is here.');
  assert.deepEqual(appended, []);
});

test('RealtimeVoiceRelay finds the final answer by admitted runId when submission id does not match transcript task ids', async (t) => {
  const keyCheck = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ items: [{ _id: '1c8ce946e6c847e6a3b32a88cce2a1e4' }] }));
  });
  await new Promise<void>((resolve) => keyCheck.listen(0, '127.0.0.1', resolve));
  t.after(() => keyCheck.close());
  const keyCheckPort = (keyCheck.address() as { port: number }).port;

  const db = new DatabaseSync(':memory:');
  const voice = new Voice({
    db,
    keys: new ProviderKeys(db, SECRET),
    costs: new Costs(db),
    endpoints: { fish: `http://127.0.0.1:${keyCheckPort}` },
  });
  await voice.addKey(ACCOUNT, 'fish', 'fish-testKey1234567890abcdefghij');
  voice.configure(ACCOUNT, { callEngine: 'fish-live' });

  let returnedAnswer = '';
  const relay = new RealtimeVoiceRelay(
    {
      voice,
      startVoiceCallChat: async () => 'call-chat-1',
      store: {
        chat: (id) => (id === 'chat-1' ? { id: 'chat-1', botId: 'bot-1', title: 'PA' } : undefined),
        bot: (id) =>
          id === 'bot-1' ? { id: 'bot-1', name: 'PA', instructions: 'Be brief.' } : undefined,
      },
      transcript: async () => ({
        entries: [
          {
            id: 10,
            kind: 'botroom.input',
            data: { runId: 'uuid-older-run' },
            model: [{ role: 'user', content: 'Old question' }],
          },
          {
            id: 11,
            kind: 'pi.assistant',
            byTaskId: 200,
            model: [{ role: 'assistant', stopReason: 'stop', content: 'Old answer.' }],
          },
          {
            id: 12,
            kind: 'botroom.input',
            data: { runId: 'uuid-voice-real' },
            model: [{ role: 'user', content: 'Is my train on time?' }],
          },
          {
            id: 13,
            kind: 'pi.assistant',
            byTaskId: 501,
            model: [
              {
                role: 'assistant',
                stopReason: 'toolUse',
                content: [{ type: 'toolCall', id: 'c1', name: 'web_search', arguments: {} }],
              },
            ],
          },
          {
            id: 14,
            kind: 'pi.assistant',
            byTaskId: 502,
            model: [
              {
                role: 'assistant',
                stopReason: 'stop',
                content: [{ type: 'text', text: 'Your train is on time.' }],
              },
            ],
          },
        ],
      }),
      submit: async (_chatId, _content, _requestId, _parentRun, options) => {
        options?.onAdmitted?.({ kind: 'run', runId: 'uuid-voice-real' });
        return {
          id: 'submission-mismatch-id',
          wait: async () => ({ status: 'completed' }),
        };
      },
      monitor: async () => ({ docs: {} }),
    },
    {
      createDriver: (_resolved, _cfg, callbacks, runTurn) => ({
        async connect() {
          callbacks.onReady({
            engine: 'fish-live',
            model: 'live-3',
            voice: '1c8ce946e6c847e6a3b32a88cce2a1e4',
            inputSampleRate: 16_000,
            outputSampleRate: 24_000,
          });
          returnedAnswer = await runTurn(
            'Is my train on time?',
            () => {},
            new AbortController().signal,
          );
          callbacks.onAssistantTranscript(returnedAnswer, true);
        },
        sendAudio() {},
        commit() {},
        bargeIn() {},
        close() {},
      }),
    },
  );

  const server = http.createServer();
  server.on('upgrade', (req, socket, head) => {
    relay.connect(req, socket, head, {
      account: ACCOUNT,
      context: 'ctx-voice-runid',
      chatId: 'chat-1',
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    relay.close();
    server.close();
  });
  const port = (server.address() as { port: number }).port;

  const client = new WebSocket(`ws://127.0.0.1:${port}`);
  t.after(() => client.close());
  const events: Array<Record<string, unknown>> = [];
  client.on('message', (data, isBinary) => {
    if (!isBinary) events.push(JSON.parse(data.toString('utf8')) as Record<string, unknown>);
  });
  await new Promise<void>((resolve) => client.on('open', () => resolve()));

  await until(() =>
    events.some((event) => event.type === 'transcript.assistant' && event.final === true),
  );
  assert.equal(returnedAnswer, 'Your train is on time.');
});

test('Fish Audio Realtime1-Mini negotiates OpenAI GA session, forwards 16k PCM, runs botroom_act, and barges in', async (t) => {
  const server = http.createServer();
  const upstream = new WebSocketServer({ noServer: true });
  t.after(() => server.close());
  t.after(() => upstream.close());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;

  const received: Array<Record<string, unknown>> = [];
  let openedUrl = '';
  let authHeader = '';
  let upstreamSocket: WebSocket | null = null;

  server.on('upgrade', (req, connection, head) => {
    authHeader = String(req.headers.authorization ?? '');
    upstream.handleUpgrade(req, connection, head, (socket) => {
      upstreamSocket = socket;
      socket.send(JSON.stringify({ type: 'session.created', session: { type: 'realtime' } }));
      socket.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
        received.push(msg);
        if (msg.type === 'session.update') {
          socket.send(JSON.stringify({ type: 'session.updated', session: msg.session }));
        }
      });
    });
  });

  const phases: string[] = [];
  const audioOut: Buffer[] = [];
  const user: Array<[string, boolean]> = [];
  const assistant: Array<[string, boolean]> = [];
  const toolRequests: string[] = [];
  const errors: string[] = [];
  let cleared = 0;
  let done = 0;
  let ready: Record<string, unknown> | null = null;

  const driver = createOpenAiCompatibleRealtimeDriver(
    'fish-realtime',
    {
      engine: 'fish-realtime',
      model: 'realtime-1-mini',
      voice: '2321552f1b0d4120b89e59a108bfa9d7',
      botName: 'PA',
      systemPrompt: 'Be concise.',
      language: 'en-GB',
      apiKey: 'fish-rt-key',
      providerConfig: { voiceId: '1c8ce946e6c847e6a3b32a88cce2a1e4' },
    },
    {
      onReady: (info) => {
        ready = info;
      },
      onPhase: (phase) => phases.push(phase),
      onAudioOut: (pcm) => audioOut.push(pcm),
      onAudioClear: () => {
        cleared += 1;
      },
      onAudioDone: () => {
        done += 1;
      },
      onUserTranscript: (text, final) => user.push([text, final]),
      onAssistantTranscript: (text, final) => assistant.push([text, final]),
      onToolStatus: () => {},
      onToolCall: async (call) => {
        toolRequests.push(call.request);
        return 'Calendar is clear.';
      },
      onError: (message) => errors.push(message),
    },
    (url, headers) => {
      openedUrl = url;
      return new WebSocket(`ws://127.0.0.1:${port}`, { headers });
    },
  );
  t.after(() => driver.close());

  await driver.connect();
  assert.equal(openedUrl, 'wss://api.fish.audio/v1/realtime?model=realtime-1-mini');
  assert.equal(authHeader, 'Bearer fish-rt-key');
  assert.deepEqual(ready, {
    engine: 'fish-realtime',
    model: 'realtime-1-mini',
    voice: '1c8ce946e6c847e6a3b32a88cce2a1e4',
    inputSampleRate: 16_000,
    outputSampleRate: 24_000,
  });

  const update = received.find((msg) => msg.type === 'session.update') as {
    session: {
      audio: {
        input: { format: { rate: number }; transcription: { language: string } };
        output: { format: { rate: number }; voice: string };
      };
      fish: { language: string; clock: string; thinking: boolean; no_backchannel: boolean };
    };
  };
  assert.equal(update.session.audio.input.format.rate, 16_000);
  assert.equal(update.session.audio.input.transcription.language, 'en');
  assert.equal(update.session.audio.output.format.rate, 24_000);
  assert.equal(update.session.audio.output.voice, '1c8ce946e6c847e6a3b32a88cce2a1e4');
  assert.equal(update.session.fish.language, 'en-GB');
  assert.equal(update.session.fish.clock, 'wall');
  assert.equal(update.session.fish.thinking, true);
  assert.equal(update.session.fish.no_backchannel, true);
  await until(() => received.some((msg) => msg.type === 'response.create'));
  const greetingCreate = received.find((msg) => msg.type === 'response.create') as {
    response?: { instructions?: string };
  };
  assert.match(
    greetingCreate.response?.instructions ?? '',
    /do not say "thanks for calling".*familiar greeting/is,
  );

  const sample16k = Buffer.alloc(640, 5);
  driver.sendAudio(sample16k);
  await until(() => received.some((msg) => msg.type === 'input_audio_buffer.append'));
  const appendedAudio = received.find((msg) => msg.type === 'input_audio_buffer.append')!;
  assert.equal(Buffer.from(String(appendedAudio.audio), 'base64').length, 640);

  const responseCreateCountBeforeTool = received.filter(
    (msg) => msg.type === 'response.create',
  ).length;
  upstreamSocket!.send(
    JSON.stringify({
      type: 'conversation.item.input_audio_transcription.completed',
      transcript: 'Check my calendar',
    }),
  );
  upstreamSocket!.send(
    JSON.stringify({
      type: 'response.function_call_arguments.done',
      call_id: 'call_1',
      name: 'botroom_act',
      arguments: JSON.stringify({
        request: 'Check my calendar',
        status_label: 'Checking calendar',
      }),
    }),
  );
  await until(() =>
    received.some(
      (msg) =>
        msg.type === 'conversation.item.create' &&
        (msg.item as { type?: string }).type === 'function_call_output',
    ),
  );
  assert.deepEqual(toolRequests, ['Check my calendar']);
  assert.equal(
    received.filter((msg) => msg.type === 'response.create').length,
    responseCreateCountBeforeTool,
  );
  assert.deepEqual(user, [['Check my calendar', true]]);

  upstreamSocket!.send(
    JSON.stringify({
      type: 'response.output_audio_transcript.delta',
      delta: 'Your calendar is clear.',
    }),
  );
  upstreamSocket!.send(
    JSON.stringify({
      type: 'response.output_audio.delta',
      delta: Buffer.from([9, 8, 7, 6]).toString('base64'),
    }),
  );
  upstreamSocket!.send(JSON.stringify({ type: 'input_audio_buffer.speech_started' }));
  await until(() => cleared === 1);
  assert.deepEqual(audioOut[0], Buffer.from([9, 8, 7, 6]));
  assert.ok(assistant.some(([text, final]) => final && text === 'Your calendar is clear.'));
  assert.ok(phases.includes('speaking'));
  assert.equal(done, 0);
  assert.deepEqual(errors, []);
  driver.close();
});

test('RealtimeVoiceRelay never writes spoken call turns into chat during fish-realtime calls', async (t) => {
  const keyCheck = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ items: [] }));
  });
  await new Promise<void>((resolve) => keyCheck.listen(0, '127.0.0.1', resolve));
  t.after(() => keyCheck.close());
  const keyPort = (keyCheck.address() as { port: number }).port;

  const db = new DatabaseSync(':memory:');
  const voice = new Voice({
    db,
    keys: new ProviderKeys(db, SECRET),
    costs: new Costs(db),
    endpoints: { fish: `http://127.0.0.1:${keyPort}` },
  });
  await voice.addKey(ACCOUNT, 'fish', 'fish-testKey1234567890abcdefghij');
  voice.configure(ACCOUNT, { callEngine: 'fish-realtime' });
  const appended: Array<[string, string, string]> = [];
  let toolResult = '';

  const relay = new RealtimeVoiceRelay(
    {
      voice,
      startVoiceCallChat: async () => 'call-chat-1',
      store: {
        chat: (id) => (id === 'chat-1' ? { id: 'chat-1', botId: 'bot-1', title: 'PA' } : undefined),
        bot: (id) =>
          id === 'bot-1' ? { id: 'bot-1', name: 'PA', instructions: 'Be brief.' } : undefined,
      },
      transcript: async () => ({
        entries: [
          {
            id: 201,
            kind: 'pi.assistant',
            byTaskId: 90001,
            model: [
              {
                role: 'assistant',
                stopReason: 'stop',
                content: [{ type: 'text', text: 'Your diary is clear today.' }],
              },
            ],
          },
        ],
      }),
      submit: async () => ({
        id: 90001,
        wait: async () => ({ status: 'completed' }),
      }),
      monitor: async () => ({ docs: {} }),
      appendVoiceTranscript: async (_chatId, role, text, engine) => {
        appended.push([role, text, engine]);
      },
    },
    {
      hangupDelayMs: 50,
      createDriver: (_resolved, _cfg, callbacks) => ({
        async connect() {
          callbacks.onReady({
            engine: 'fish-realtime',
            model: 'realtime-1-mini',
            voice: '2321552f1b0d4120b89e59a108bfa9d7',
            inputSampleRate: 16_000,
            outputSampleRate: 24_000,
          });
          callbacks.onUserTranscript('Check my diary', true);
          callbacks.onAssistantTranscript('Give me a moment while I check.', true);
          toolResult = await callbacks.onToolCall({
            id: 'call-1',
            name: 'botroom_act',
            request: 'Check diary',
            urgentSummary: 'Checking diary',
          });
          callbacks.onAssistantTranscript(toolResult, true);
        },
        sendAudio() {},
        commit() {},
        bargeIn() {},
        close() {},
      }),
    },
  );

  const server = http.createServer();
  server.on('upgrade', (req, socket, head) => {
    relay.connect(req, socket, head, {
      account: ACCOUNT,
      context: 'ctx-fish-realtime',
      chatId: 'chat-1',
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    relay.close();
    server.close();
  });
  const port = (server.address() as { port: number }).port;

  const client = new WebSocket(`ws://127.0.0.1:${port}`);
  t.after(() => client.close());
  const events: Array<Record<string, unknown>> = [];
  client.on('message', (data, isBinary) => {
    if (!isBinary) events.push(JSON.parse(data.toString('utf8')) as Record<string, unknown>);
  });
  await new Promise<void>((resolve) => client.on('open', () => resolve()));

  await until(() =>
    events.some(
      (event) =>
        event.type === 'transcript.assistant' &&
        event.final === true &&
        event.text === 'Your diary is clear today.',
    ),
  );
  assert.equal(toolResult, 'Your diary is clear today.');
  assert.deepEqual(appended, []);
});

test('Fish Audio Realtime1-Mini defers tool output until speaking finishes, accumulates user deltas, and supports end_call', async (t) => {
  const server = http.createServer();
  const upstream = new WebSocketServer({ noServer: true });
  t.after(() => server.close());
  t.after(() => upstream.close());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;

  const received: Array<Record<string, unknown>> = [];
  let upstreamSocket: WebSocket | null = null;
  server.on('upgrade', (_req, connection, head) => {
    upstream.handleUpgrade(_req, connection, head, (socket) => {
      upstreamSocket = socket;
      socket.send(JSON.stringify({ type: 'session.created', session: { type: 'realtime' } }));
      socket.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
        received.push(msg);
        if (msg.type === 'session.update') {
          socket.send(JSON.stringify({ type: 'session.updated', session: msg.session }));
        }
      });
    });
  });

  const userTranscripts: Array<[string, boolean]> = [];
  const endReasons: Array<string | undefined> = [];

  const driver = createOpenAiCompatibleRealtimeDriver(
    'fish-realtime',
    {
      engine: 'fish-realtime',
      model: 'realtime-1-mini',
      voice: '2321552f1b0d4120b89e59a108bfa9d7',
      botName: 'PA',
      systemPrompt: 'Be brief.',
      language: 'en-GB',
      apiKey: 'fish-rt-key',
      providerConfig: {},
    },
    {
      onReady() {},
      onPhase() {},
      onAudioOut() {},
      onAudioClear() {},
      onAudioDone() {},
      onUserTranscript(text, final) {
        userTranscripts.push([text, final]);
      },
      onAssistantTranscript() {},
      onToolStatus() {},
      async onToolCall() {
        return 'DevBot acknowledged your message.';
      },
      onEndCall(reason) {
        endReasons.push(reason);
      },
      onError() {},
    },
    (_url, headers) => new WebSocket(`ws://127.0.0.1:${port}`, { headers }),
  );

  await driver.connect();
  const update = received.find((msg) => msg.type === 'session.update') as {
    session: { tools: Array<{ name: string }> };
  };
  assert.deepEqual(
    update.session.tools.map((tool) => tool.name),
    ['botroom_act', 'end_call'],
  );

  upstreamSocket!.send(
    JSON.stringify({
      type: 'conversation.item.input_audio_transcription.delta',
      delta: 'Please message ',
    }),
  );
  upstreamSocket!.send(
    JSON.stringify({
      type: 'conversation.item.input_audio_transcription.delta',
      delta: 'DevBot.',
    }),
  );
  await until(() => userTranscripts.length >= 2);
  assert.deepEqual(userTranscripts, [
    ['Please message', false],
    ['Please message DevBot.', false],
  ]);

  upstreamSocket!.send(
    JSON.stringify({
      type: 'response.output_audio.delta',
      delta: Buffer.from([1, 2, 3, 4]).toString('base64'),
    }),
  );
  upstreamSocket!.send(
    JSON.stringify({
      type: 'response.function_call_arguments.done',
      call_id: 'call_mid_speech',
      name: 'botroom_act',
      arguments: JSON.stringify({ request: 'Message DevBot' }),
    }),
  );
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(
    received.some(
      (msg) =>
        msg.type === 'conversation.item.create' &&
        (msg.item as { call_id?: string })?.call_id === 'call_mid_speech',
    ),
    false,
    'must not send function_call_output while the bot is still speaking',
  );

  upstreamSocket!.send(JSON.stringify({ type: 'response.output_audio.done' }));
  await until(() =>
    received.some(
      (msg) =>
        msg.type === 'conversation.item.create' &&
        (msg.item as { call_id?: string })?.call_id === 'call_mid_speech',
    ),
  );

  upstreamSocket!.send(
    JSON.stringify({
      type: 'response.output_audio_transcript.delta',
      delta: 'Talk soon, bye!',
    }),
  );
  upstreamSocket!.send(
    JSON.stringify({
      type: 'response.output_audio.delta',
      delta: Buffer.from([5, 6, 7, 8]).toString('base64'),
    }),
  );
  upstreamSocket!.send(
    JSON.stringify({
      type: 'response.function_call_arguments.done',
      call_id: 'call_bye',
      name: 'end_call',
      arguments: JSON.stringify({ reason: 'Caller said goodbye' }),
    }),
  );
  assert.equal(endReasons.length, 0, 'waits until goodbye audio finishes before hanging up');
  upstreamSocket!.send(JSON.stringify({ type: 'response.output_audio.done' }));
  await until(() => endReasons.length === 1);
  assert.deepEqual(endReasons, ['Caller said goodbye']);
  driver.close();
});

test('RealtimeVoiceRelay saves the transcript after every final turn, then on hangup, and handles bot end_call', async (t) => {
  const keyCheck = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ items: [] }));
  });
  await new Promise<void>((resolve) => keyCheck.listen(0, '127.0.0.1', resolve));
  t.after(() => keyCheck.close());
  const keyPort = (keyCheck.address() as { port: number }).port;

  const db = new DatabaseSync(':memory:');
  const voice = new Voice({
    db,
    keys: new ProviderKeys(db, SECRET),
    costs: new Costs(db),
    endpoints: { fish: `http://127.0.0.1:${keyPort}` },
  });
  await voice.addKey(ACCOUNT, 'fish', 'fish-testKey1234567890abcdefghij');
  voice.configure(ACCOUNT, { callEngine: 'fish-realtime' });

  const saved: Array<{
    callId?: string | null;
    engine: string;
    turns: Array<{ role: string; text: string }>;
    inProgress: boolean;
  }> = [];
  const endedCalls: Array<[string, string, string | undefined]> = [];

  const relay = new RealtimeVoiceRelay(
    {
      voice,
      startVoiceCallChat: async () => 'call-chat-1',
      calls: {
        active: () => ({
          id: 'call-99',
          status: 'answered',
          botId: 'bot-1',
          chatId: 'chat-1',
          trigger: 'user_call',
          reason: null,
        }),
        end: (account, callId, reason) => {
          endedCalls.push([account, callId, reason]);
        },
        saveTranscript: (input) => {
          saved.push({
            callId: input.callId,
            engine: input.engine,
            turns: input.turns.map(({ role, text }) => ({ role, text })),
            inProgress: input.inProgress === true,
          });
        },
      },
      store: {
        chat: (id) => (id === 'chat-1' ? { id: 'chat-1', botId: 'bot-1', title: 'PA' } : undefined),
        bot: (id) =>
          id === 'bot-1' ? { id: 'bot-1', name: 'PA', instructions: 'Be brief.' } : undefined,
      },
      transcript: async () => ({ entries: [] }),
      submit: async () => ({ id: 1, wait: async () => ({ status: 'completed' }) }),
      monitor: async () => ({ docs: {} }),
    },
    {
      hangupDelayMs: 50,
      createDriver: (_resolved, _cfg, callbacks) => ({
        async connect() {
          callbacks.onReady({
            engine: 'fish-realtime',
            model: 'realtime-1-mini',
            voice: '2321552f1b0d4120b89e59a108bfa9d7',
            inputSampleRate: 16_000,
            outputSampleRate: 24_000,
          });
          callbacks.onUserTranscript('Thanks, bye!', true);
          callbacks.onAssistantTranscript('Bye for now!', true);
          callbacks.onEndCall?.('Caller said goodbye');
        },
        sendAudio() {},
        commit() {},
        bargeIn() {},
        close() {},
      }),
    },
  );

  const server = http.createServer();
  server.on('upgrade', (req, socket, head) => {
    relay.connect(req, socket, head, {
      account: ACCOUNT,
      context: 'ctx-end-call',
      chatId: 'chat-1',
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    relay.close();
    server.close();
  });
  const port = (server.address() as { port: number }).port;

  const client = new WebSocket(`ws://127.0.0.1:${port}`);
  t.after(() => client.close());
  const events: Array<Record<string, unknown>> = [];
  client.on('message', (data, isBinary) => {
    if (!isBinary) events.push(JSON.parse(data.toString('utf8')) as Record<string, unknown>);
  });
  await new Promise<void>((resolve) => client.on('open', () => resolve()));

  await until(() => events.some((event) => event.type === 'call.end'));
  await until(() => saved.at(-1)?.inProgress === false && endedCalls.length === 1);
  assert.deepEqual(endedCalls, [[ACCOUNT, 'call-99', 'completed']]);
  const heard = { role: 'user', text: 'Thanks, bye!' };
  const said = { role: 'assistant', text: 'Bye for now!' };
  const call = { callId: 'call-99', engine: 'fish-realtime' };
  assert.deepEqual(saved, [
    { ...call, turns: [heard], inProgress: true },
    { ...call, turns: [heard, said], inProgress: true },
    { ...call, turns: [heard, said], inProgress: false },
  ]);
});

test('buildVoiceSystemPrompt lists live computers and apps and forbids denying capabilities from memory', async () => {
  const { botName, prompt } = await buildVoiceSystemPrompt(
    {
      store: {
        chat: () => ({ id: 'chat-1', botId: 'bot-pa', title: 'Desk' }),
        bot: () => ({ id: 'bot-pa', name: 'PA', instructions: 'Be helpful.' }),
      },
      transcript: async () => ({ entries: [] }),
      submit: async () => ({ id: '1', wait: async () => {} }),
      monitor: async () => ({}),
      cloud: {
        manager: { enabled: true },
        admits: (id) => id === 'bot-pa',
        hostsAllowed: () => true,
      },
      execution: {
        workers: () => [
          {
            id: 'w1',
            name: 'Hume MacBook',
            revoked: 0,
            account: ACCOUNT,
            access: 'full',
            botIds: [],
            online: true,
          },
          {
            id: 'w2',
            name: 'Descartes',
            revoked: 0,
            account: ACCOUNT,
            access: 'ask',
            botIds: ['bot-pa'],
            online: false,
          },
          {
            id: 'w3',
            name: 'Revoked Laptop',
            revoked: 1,
            account: ACCOUNT,
            access: 'full',
            botIds: [],
            online: true,
          },
          {
            id: 'w4',
            name: 'Disabled Box',
            revoked: 0,
            account: ACCOUNT,
            access: 'off',
            botIds: [],
            online: true,
          },
          {
            id: 'w5',
            name: 'Other Bot Box',
            revoked: 0,
            account: ACCOUNT,
            access: 'full',
            botIds: ['bot-other'],
            online: true,
          },
        ],
      },
      appConnections: {
        connected: (_acct, tool) =>
          tool === 'gmail_search' ||
          tool === 'google_calendar_events' ||
          tool === 'github_list_repos',
      },
      homeAssistant: { host: () => 'http://ha.local:8123' },
      appleHealth: { view: () => ({ connected: true }) },
      people: () => [{ key: ACCOUNT, name: 'Bhekani Khumalo' }],
      aboutYou: {
        applies: () => ({ used: true }),
        promptBlock: () => 'Bhekani Khumalo goes by BK.',
      },
      workItems: {
        forChat: () => [
          {
            title: 'Reply to HMRC penalty notice',
            status: 'waiting',
            waitingOn: 'BK confirmation',
            priority: 2,
          },
          {
            title: 'Check BA refund status',
            status: 'open',
            nextAction: 'Verify claim email',
            priority: 1,
          },
        ],
      },
    },
    ACCOUNT,
    'chat-1',
    'bot-pa',
  );
  assert.equal(botName, 'PA');
  assert.match(prompt, /speaking on a live phone call with BK inside Botroom/);
  assert.match(prompt, /Own cloud computer: available through botroom_act/);
  assert.match(prompt, /Hume MacBook \(online\), Descartes \(offline\)/);
  assert.doesNotMatch(prompt, /Revoked Laptop|Disabled Box|Other Bot Box/);
  assert.match(
    prompt,
    /Connected apps: Gmail, Google Calendar, GitHub, Home Assistant, Apple Health/,
  );
  assert.match(prompt, /never claim you lack a computer, browser, tool, or integration/i);
  assert.match(prompt, /Pending items waiting on BK/);
  assert.match(prompt, /Reply to HMRC penalty notice \(waiting on BK confirmation\)/);
  assert.doesNotMatch(prompt, /By the way, before you go/);
  assert.match(
    prompt,
    /If the person has said they want to stop, leave it there, or are done, do not bring up pending items/,
  );

  const inbound = openingPrompt({
    engine: 'fish-realtime',
    model: 'realtime-1-mini',
    voice: 'reese',
    botName: 'PA',
    personName: 'BK',
    systemPrompt: prompt,
    language: 'en-GB',
    apiKey: 'k',
    providerConfig: {},
  });
  assert.match(inbound, /BK just called you/);
  assert.match(inbound, /Hey BK, what's up\?/);
  assert.match(inbound, /do not say "thanks for calling"/i);

  const outbound = openingPrompt({
    engine: 'fish-realtime',
    model: 'realtime-1-mini',
    voice: 'reese',
    botName: 'PA',
    personName: 'BK',
    opening: 'Flight BA 56 is delayed by two hours.',
    systemPrompt: prompt,
    language: 'en-GB',
    apiKey: 'k',
    providerConfig: {},
  });
  assert.match(outbound, /You called BK and they just picked up/);
  assert.match(outbound, /do not formally introduce yourself or ask "how can I help you\?"/i);
  assert.match(outbound, /Flight BA 56 is delayed by two hours/);
});

test('Streaming Cascade picks caramel-pcm and streams aligned 24kHz PCM chunks with tone and bearer auth', async (t) => {
  const requests: Array<{ path: string; auth: string | undefined; body: Record<string, unknown> }> =
    [];
  const chunkA = Buffer.from([1, 2, 3, 4, 5]);
  const chunkB = Buffer.from([6, 7, 8, 9, 10]);
  const server = http.createServer(async (req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok' }));
      return;
    }
    const parts: Buffer[] = [];
    for await (const part of req) parts.push(Buffer.from(part));
    requests.push({
      path: req.url ?? '',
      auth: req.headers.authorization,
      body: JSON.parse(Buffer.concat(parts).toString('utf8')) as Record<string, unknown>,
    });
    res.writeHead(200, { 'content-type': 'audio/pcm; rate=24000; channels=1' });
    res.write(chunkA);
    await new Promise((resolve) => setTimeout(resolve, 10));
    res.end(chunkB);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const port = (server.address() as { port: number }).port;

  const db = new DatabaseSync(':memory:');
  const voice = new Voice({
    db,
    keys: new ProviderKeys(db, SECRET),
    costs: new Costs(db),
  });
  await voice.saveProvider(
    ACCOUNT,
    'caramel',
    {
      baseUrl: `http://127.0.0.1:${port}/v1`,
      voice: 'caramel-2-male',
      tone: 'excited',
      model: 'caramel-2',
    },
    'gateway-secret-token',
  );
  voice.configure(ACCOUNT, { ttsEngine: 'caramel' });

  assert.equal(pickStreamingTtsBackend(voice, ACCOUNT, 'auto'), 'caramel-pcm');
  assert.equal(pickStreamingTtsBackend(voice, ACCOUNT, 'caramel-pcm'), 'caramel-pcm');

  const received: Buffer[] = [];
  const player = createStreamingTtsPlayer({
    voice,
    account: ACCOUNT,
    botVoice: 'aura-2-thalia-en',
    preferred: 'auto',
    onPcm24k: (pcm) => received.push(Buffer.from(pcm)),
  });
  assert.equal(player.backend, 'caramel-pcm');

  await player.speakChunk('Hey, um, this is Caramel live.', new AbortController().signal);
  player.close();

  assert.equal(requests.length, 1);
  assert.equal(requests[0]!.path, '/v1/audio/speech');
  assert.equal(requests[0]!.auth, 'Bearer gateway-secret-token');
  assert.deepEqual(requests[0]!.body, {
    model: 'caramel-2',
    voice: 'caramel-2-male',
    input: 'Hey, um, this is Caramel live.',
    response_format: 'pcm',
    tone: 'excited',
  });
  assert.ok(received.every((buf) => buf.length % 2 === 0));
  assert.deepEqual(Buffer.concat(received), Buffer.concat([chunkA, chunkB]));
});

function boundPort(server: http.Server): number {
  const { port } = Object.assign({ port: 0 }, server.address());
  assert.ok(port > 0);
  return port;
}

test('Fish Audio Realtime1-Mini suppresses repeated tool-wait fillers, resets on barge-in, and surfaces failed responses', async (t) => {
  const server = http.createServer();
  const upstream = new WebSocketServer({ noServer: true });
  t.after(() => server.close());
  t.after(() => upstream.close());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = boundPort(server);

  type UpstreamClientEvent = {
    type?: string;
    session?: unknown;
    item?: { type?: string; call_id?: string };
  };
  const received: UpstreamClientEvent[] = [];
  let upstreamSocket: WebSocket | null = null;
  server.on('upgrade', (_req, connection, head) => {
    upstream.handleUpgrade(_req, connection, head, (socket) => {
      upstreamSocket = socket;
      socket.send(JSON.stringify({ type: 'session.created', session: { type: 'realtime' } }));
      socket.on('message', (raw) => {
        const msg: UpstreamClientEvent = JSON.parse(raw.toString('utf8'));
        received.push(msg);
        if (msg.type === 'session.update') {
          socket.send(JSON.stringify({ type: 'session.updated', session: msg.session }));
        }
      });
    });
  });

  const audioOut: Buffer[] = [];
  const assistant: Array<[string, boolean]> = [];
  const phases: string[] = [];
  const errors: string[] = [];
  let resolveTool: ((value: string) => void) | null = null;

  const driver = createOpenAiCompatibleRealtimeDriver(
    'fish-realtime',
    {
      engine: 'fish-realtime',
      model: 'realtime-1-mini',
      voice: '2321552f1b0d4120b89e59a108bfa9d7',
      botName: 'PA',
      systemPrompt: 'Be brief.',
      language: 'en-GB',
      apiKey: 'fish-rt-key',
      providerConfig: {},
    },
    {
      onReady() {},
      onPhase(phase) {
        phases.push(phase);
      },
      onAudioOut(pcm) {
        audioOut.push(Buffer.from(pcm));
      },
      onAudioClear() {},
      onAudioDone() {},
      onUserTranscript() {},
      onAssistantTranscript(text, final) {
        assistant.push([text, final]);
      },
      onToolStatus() {},
      onToolCall() {
        return new Promise<string>((resolve) => {
          resolveTool = resolve;
        });
      },
      onError(message) {
        errors.push(message);
      },
    },
    (_url, headers) => new WebSocket(`ws://127.0.0.1:${port}`, { headers }),
  );
  t.after(() => driver.close());

  await driver.connect();

  const sendSpokenResponse = (text: string, audioBytes: number[]) => {
    upstreamSocket!.send(JSON.stringify({ type: 'response.created' }));
    upstreamSocket!.send(
      JSON.stringify({ type: 'response.output_audio_transcript.delta', delta: text }),
    );
    upstreamSocket!.send(
      JSON.stringify({
        type: 'response.output_audio.delta',
        delta: Buffer.from(audioBytes).toString('base64'),
      }),
    );
    upstreamSocket!.send(JSON.stringify({ type: 'response.output_audio.done' }));
    upstreamSocket!.send(
      JSON.stringify({ type: 'response.done', response: { status: 'completed' } }),
    );
  };

  upstreamSocket!.send(
    JSON.stringify({
      type: 'response.function_call_arguments.done',
      call_id: 'call_brief',
      name: 'botroom_act',
      arguments: JSON.stringify({
        request: 'Give me a daily briefing',
        status_label: 'Checking your day',
        execute_now: true,
      }),
    }),
  );
  await until(() => resolveTool !== null);

  sendSpokenResponse('Just a moment here.', [1, 1]);
  sendSpokenResponse('Hang tight, almost done.', [2, 2]);
  sendSpokenResponse('Thanks for hanging on, almost done.', [3, 3]);
  sendSpokenResponse('Still processing, one more moment.', [4, 4]);
  await until(() => assistant.some(([text, final]) => final && text === 'Just a moment here.'));
  await new Promise((resolve) => setTimeout(resolve, 30));

  assert.deepEqual(
    assistant.filter(([, final]) => final).map(([text]) => text),
    ['Just a moment here.'],
  );
  assert.deepEqual(audioOut, [Buffer.from([1, 1])]);
  assert.equal(phases.at(-1), 'thinking');

  upstreamSocket!.send(JSON.stringify({ type: 'input_audio_buffer.speech_started' }));
  sendSpokenResponse('Yes, still checking.', [5, 5]);
  sendSpokenResponse('One more moment.', [6, 6]);
  await until(() => assistant.some(([text, final]) => final && text === 'Yes, still checking.'));
  await new Promise((resolve) => setTimeout(resolve, 30));

  assert.deepEqual(
    assistant.filter(([, final]) => final).map(([text]) => text),
    ['Just a moment here.', 'Yes, still checking.'],
  );
  assert.deepEqual(audioOut, [Buffer.from([1, 1]), Buffer.from([5, 5])]);

  upstreamSocket!.send(JSON.stringify({ type: 'response.created' }));
  upstreamSocket!.send(
    JSON.stringify({ type: 'response.output_audio_transcript.delta', delta: 'Hang tight again.' }),
  );
  await new Promise((resolve) => setTimeout(resolve, 25));
  resolveTool!('Calendar is clear today.');
  await until(() =>
    received.some(
      (msg) => msg.type === 'conversation.item.create' && msg.item?.call_id === 'call_brief',
    ),
  );
  upstreamSocket!.send(
    JSON.stringify({
      type: 'response.output_audio.delta',
      delta: Buffer.from([7, 7]).toString('base64'),
    }),
  );
  upstreamSocket!.send(JSON.stringify({ type: 'response.output_audio.done' }));
  upstreamSocket!.send(
    JSON.stringify({ type: 'response.done', response: { status: 'completed' } }),
  );

  sendSpokenResponse('Your calendar is clear today.', [9, 9]);
  await until(() =>
    assistant.some(([text, final]) => final && text === 'Your calendar is clear today.'),
  );

  assert.deepEqual(
    assistant.filter(([, final]) => final).map(([text]) => text),
    ['Just a moment here.', 'Yes, still checking.', 'Your calendar is clear today.'],
  );
  assert.deepEqual(audioOut, [Buffer.from([1, 1]), Buffer.from([5, 5]), Buffer.from([9, 9])]);

  upstreamSocket!.send(
    JSON.stringify({
      type: 'response.done',
      response: {
        status: 'failed',
        status_details: { error: { code: 'response_failed', message: 'Tool timed out.' } },
      },
    }),
  );
  await until(() => errors.length === 1);
  assert.deepEqual(errors, ['Tool timed out.']);
  driver.close();
});

test('RealtimeVoiceRelay hands off slow botroom_act calls before toolTimeoutMs without crashing when the run finishes later', async (t) => {
  const keyCheck = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ items: [] }));
  });
  await new Promise<void>((resolve) => keyCheck.listen(0, '127.0.0.1', resolve));
  t.after(() => keyCheck.close());
  const keyPort = boundPort(keyCheck);

  const db = new DatabaseSync(':memory:');
  const voice = new Voice({
    db,
    keys: new ProviderKeys(db, SECRET),
    costs: new Costs(db),
    endpoints: { fish: `http://127.0.0.1:${keyPort}` },
  });
  await voice.addKey(ACCOUNT, 'fish', 'fish-testKey1234567890abcdefghij');
  voice.configure(ACCOUNT, { callEngine: 'fish-realtime' });

  let finishRun: () => void = () => {};
  let runStarted = false;
  let toolResult = '';

  const relay = new RealtimeVoiceRelay(
    {
      voice,
      startVoiceCallChat: async () => 'call-chat-1',
      store: {
        chat: (id) => (id === 'chat-1' ? { id: 'chat-1', botId: 'bot-1', title: 'PA' } : undefined),
        bot: (id) =>
          id === 'bot-1' ? { id: 'bot-1', name: 'PA', instructions: 'Be brief.' } : undefined,
      },
      transcript: async () => ({ entries: [] }),
      submit: async () => ({
        id: 90002,
        wait: () =>
          new Promise<void>((resolve) => {
            runStarted = true;
            finishRun = resolve;
          }),
      }),
      monitor: async () => ({ docs: {} }),
    },
    {
      toolTimeoutMs: 40,
      createDriver: (_resolved, _cfg, callbacks) => ({
        async connect() {
          callbacks.onReady({
            engine: 'fish-realtime',
            model: 'realtime-1-mini',
            voice: '2321552f1b0d4120b89e59a108bfa9d7',
            inputSampleRate: 16_000,
            outputSampleRate: 24_000,
          });
          toolResult = await callbacks.onToolCall({
            id: 'call-slow',
            name: 'botroom_act',
            request: 'Give me a daily briefing',
            urgentSummary: 'Checking your day',
          });
          callbacks.onAssistantTranscript(toolResult, true);
        },
        sendAudio() {},
        commit() {},
        bargeIn() {},
        close() {},
      }),
    },
  );

  const server = http.createServer();
  server.on('upgrade', (req, socket, head) => {
    relay.connect(req, socket, head, {
      account: ACCOUNT,
      context: 'ctx-slow-tool',
      chatId: 'chat-1',
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    relay.close();
    server.close();
  });
  const port = boundPort(server);

  const client = new WebSocket(`ws://127.0.0.1:${port}`);
  t.after(() => client.close());
  await new Promise<void>((resolve) => client.on('open', () => resolve()));

  await until(() => toolResult.length > 0);
  assert.match(toolResult, /still running in the background/i);
  assert.match(toolResult, /post the full answer in chat/i);
  assert.equal(runStarted, true);
  finishRun();
  await new Promise((resolve) => setTimeout(resolve, 20));
});

test('buildVoiceSystemPrompt includes visible teammate bots, keeps recent brief text, and prevents repeated pending nudges', async () => {
  const longBrief =
    'Daily noon brief: ' +
    'A'.repeat(420) +
    ' Important tail detail about invoice verification and travel window.';
  const { prompt } = await buildVoiceSystemPrompt(
    {
      store: {
        chat: (id) => {
          if (id === 'chat-pa') return { id, botId: 'bot-pa', title: 'Desk' };
          if (id === 'chat-fin') return { id, botId: 'bot-fin', title: 'Finance Desk' };
          if (id === 'chat-sec') return { id, botId: 'bot-sec', title: 'Private Desk' };
          return undefined;
        },
        bot: (id) => {
          if (id === 'bot-pa') return { id, name: 'PA', instructions: 'Coordinate the day.' };
          if (id === 'bot-fin') return { id, name: 'FinanceBot', instructions: 'Track bills.' };
          return undefined;
        },
        bots: () => [
          { id: 'bot-pa', name: 'PA' },
          { id: 'bot-fin', name: 'FinanceBot' },
          { id: 'bot-dev', name: 'DevBot' },
          { id: 'bot-sec', name: 'HiddenBot' },
        ],
        chats: () => [
          { id: 'chat-pa', botId: 'bot-pa', kind: 'desk' },
          { id: 'chat-fin', botId: 'bot-fin', kind: 'desk' },
          { id: 'chat-sec', botId: 'bot-sec', kind: 'desk' },
        ],
      },
      privacy: {
        canSeeBot: (_acct, id) => id !== 'bot-sec',
        canSeeChat: (_acct, id) => id !== 'chat-sec',
      },
      attention: {
        pending: () => [
          {
            chatId: 'chat-fin',
            kind: 'input',
            body: 'Approve utility transfer',
          },
          {
            chatId: 'chat-sec',
            kind: 'input',
            body: 'Secret household note',
          },
        ],
      },
      workItems: {
        forChat: (chatId) => {
          if (chatId === 'chat-pa') {
            return [
              {
                title: 'Confirm login provider',
                status: 'waiting',
                waitingOn: 'site URL',
                priority: 2,
              },
            ];
          }
          if (chatId === 'chat-fin') {
            return [
              {
                title: 'Reconcile monthly statement',
                status: 'waiting',
                waitingOn: 'receipt upload',
                priority: 1,
              },
            ];
          }
          return [];
        },
      },
      transcript: async () => ({
        entries: [
          {
            model: [{ role: 'assistant', content: longBrief }],
          },
        ],
      }),
      submit: async () => ({ id: '1', wait: async () => {} }),
      monitor: async () => ({}),
    },
    ACCOUNT,
    'chat-pa',
    'bot-pa',
  );

  assert.match(prompt, /Other bots in this workspace:/);
  assert.match(prompt, /Teammate bots: FinanceBot, DevBot\./);
  assert.match(prompt, /- FinanceBot: Approve utility transfer/);
  assert.match(prompt, /- FinanceBot: Reconcile monthly statement \(waiting on receipt upload\)/);
  assert.doesNotMatch(prompt, /HiddenBot|Secret household note/);
  assert.match(prompt, /Important tail detail about invoice verification and travel window\./);
  assert.match(prompt, /Mention pending items at most once per call/);
  assert.match(prompt, /never repeat an item you already mentioned on this call/i);
  assert.match(prompt, /to-do gathering exercise/i);
  assert.match(prompt, /mishears Botroom terms or product names phonetically/i);
  assert.match(prompt, /post-call wrap-up will post a clean summary in chat/i);
  assert.match(BOTROOM_ACT_TOOL.description, /strictly read-only and non-blocking/i);
  assert.match(BOTROOM_ACT_TOOL.description, /execute_now: true ONLY when the caller explicitly/i);
});

test('buildVoiceSystemPrompt states clearly when no other bots have waiting items', async () => {
  const { prompt } = await buildVoiceSystemPrompt(
    {
      store: {
        chat: () => ({ id: 'chat-pa', botId: 'bot-pa', title: 'Desk' }),
        bot: () => ({ id: 'bot-pa', name: 'PA' }),
        bots: () => [
          { id: 'bot-pa', name: 'PA' },
          { id: 'bot-dev', name: 'DevBot' },
        ],
        chats: () => [{ id: 'chat-dev', botId: 'bot-dev', kind: 'desk' }],
      },
      attention: { pending: () => [] },
      workItems: { forChat: () => [] },
      transcript: async () => ({ entries: [] }),
      submit: async () => ({ id: '1', wait: async () => {} }),
      monitor: async () => ({}),
    },
    ACCOUNT,
    'chat-pa',
    'bot-pa',
  );

  assert.match(prompt, /Teammate bots: DevBot\./);
  assert.match(prompt, /Nothing is currently flagged as waiting on the person from other bots\./);
});

test('scheduled briefing calls check in first and resolveScheduledOpening expands truncated reasons', () => {
  const fullBrief =
    'Midday update.\nItem 1: unpaid book order.\nItem 2: invoice due tomorrow.\nItem 3: partner call at 08:00.';
  const resolved = resolveScheduledOpening(
    {
      status: 'answered',
      chatId: 'chat-1',
      botId: 'bot-1',
      trigger: 'schedule',
      reason: fullBrief.slice(0, 40),
    },
    'chat-1',
    'bot-1',
    fullBrief,
  );
  assert.equal(resolved, fullBrief);

  const urgent = resolveScheduledOpening(
    {
      status: 'answered',
      chatId: 'chat-1',
      botId: 'bot-1',
      trigger: 'urgent',
      reason: 'Gate alarm triggered.',
    },
    'chat-1',
    'bot-1',
    fullBrief,
  );
  assert.equal(urgent, 'Gate alarm triggered.');

  const prompt = openingPrompt({
    engine: 'fish-realtime',
    model: 'realtime-1-mini',
    voice: 'reese',
    botName: 'Assistant',
    personName: 'Alex',
    systemPrompt: '',
    opening: fullBrief,
    openingKind: 'briefing',
    language: 'en',
    apiKey: null,
    providerConfig: {},
  });
  assert.doesNotMatch(prompt, /\bMessage:\s*"/);
  assert.doesNotMatch(prompt, /Item 3: partner call/);
  assert.match(prompt, /ask whether now is a good time/);
  assert.match(prompt, /do not read out, list, or explain any item yet/);
  assert.match(prompt, /Never thank them for an update/i);

  const rules = callSystemPrompt('Base.', fullBrief, 'briefing');
  assert.match(rules, /^Base\./);
  assert.match(rules, /one at a time, most urgent first/);
  assert.match(rules, /then stop and wait for their reply/);
  assert.match(rules, /Never read it out, recite it, or list several items in one turn/);
  assert.match(rules, /Item 3: partner call at 08:00\./);

  const urgentRules = callSystemPrompt('Base.', 'Gate alarm triggered.', 'reason');
  assert.match(urgentRules, /deliver the prepared update below/);
  assert.equal(callSystemPrompt('Base.', undefined, undefined), 'Base.');

  const base = {
    engine: 'call-cascade',
    model: 'm',
    voice: 'v',
    botName: 'Assistant',
    personName: 'Alex',
    systemPrompt: '',
    language: 'en',
    apiKey: null,
    providerConfig: {},
  };
  assert.equal(
    spokenOpening({ ...base, opening: fullBrief, openingKind: 'briefing' }),
    briefingCheckIn('Alex'),
  );
  assert.equal(
    briefingCheckIn('Alex'),
    "Hi Alex, I've got your briefing ready. Have you got a few minutes to go through it?",
  );
  assert.equal(
    spokenOpening({ ...base, opening: 'Gate alarm triggered.', openingKind: 'reason' }),
    'Gate alarm triggered.',
  );
  assert.equal(spokenOpening(base), undefined);
});

test('voice pending and teammate summaries filter out internal audits, monitors, and vendor-only waits', async () => {
  const refs = extractPersonRefs('Ian Nelson', 'Ian');
  assert.equal(
    isWaitingOnPerson(
      {
        title: 'Internal queue check',
        kind: 'task',
        authority: 'read',
        status: 'waiting',
        waitingOn: 'Waiting in queue for next check',
      },
      refs,
    ),
    false,
  );
  assert.equal(
    isWaitingOnPerson(
      {
        title: 'Confirm wire transfer',
        kind: 'task',
        authority: 'read',
        status: 'waiting',
        waitingOn: 'IN to confirm wire transfer',
      },
      refs,
    ),
    true,
  );

  const { prompt } = await buildVoiceSystemPrompt(
    {
      store: {
        chat: () => ({ id: 'chat-main', botId: 'bot-main', title: 'Desk' }),
        bot: () => ({ id: 'bot-main', name: 'DeskBot' }),
        bots: () => [
          { id: 'bot-main', name: 'DeskBot' },
          { id: 'bot-ops', name: 'OpsBot' },
        ],
        chats: () => [
          { id: 'chat-main', botId: 'bot-main', kind: 'desk' },
          { id: 'chat-ops', botId: 'bot-ops', kind: 'desk' },
        ],
      },
      people: () => [{ key: ACCOUNT, name: 'Alex Smith' }],
      attention: { pending: () => [] },
      workItems: {
        forChat: (chatId) =>
          chatId === 'chat-main'
            ? [
                {
                  title: 'Weekly roster audit: verify handoff receipts',
                  kind: 'task',
                  authority: 'read',
                  status: 'waiting',
                  lastOutcome: 'wait',
                  waitingOn:
                    'Authorized specialist receipt records and verification of after-hours delivery',
                },
                {
                  title: 'Vendor dispute follow-up',
                  kind: 'task',
                  authority: 'read',
                  status: 'waiting',
                  lastOutcome: 'wait',
                  waitingOn: 'Vendor reply/allocation confirmation (closed until 4 Jan)',
                },
                {
                  title: 'Choose travel insurance renewal',
                  kind: 'task',
                  authority: 'ask',
                  status: 'waiting',
                  lastOutcome: 'ask',
                  waitingOn: 'Alex to pick a travel policy before cover ends',
                },
              ]
            : [
                {
                  title: 'Quarterly rate monitor',
                  kind: 'monitor',
                  authority: 'read',
                  status: 'waiting',
                  waitingOn: 'Next 3-day check ~23 Dec',
                },
                {
                  title: 'Send monthly invoice',
                  kind: 'task',
                  authority: 'ask',
                  status: 'waiting',
                  waitingOn: 'Alex to share the monthly receipt',
                },
              ],
      },
      transcript: async () => ({ entries: [] }),
      submit: async () => ({ id: '1', wait: async () => {} }),
      monitor: async () => ({}),
    },
    ACCOUNT,
    'chat-main',
    'bot-main',
  );

  assert.match(prompt, /Pending items waiting on Alex:/);
  assert.match(prompt, /Choose travel insurance renewal/);
  assert.doesNotMatch(prompt, /Weekly roster audit/);
  assert.doesNotMatch(prompt, /Vendor dispute follow-up/);
  assert.match(prompt, /- OpsBot: Send monthly invoice/);
  assert.doesNotMatch(prompt, /Quarterly rate monitor/);
  assert.match(prompt, /to-do gathering exercise/i);
  assert.match(prompt, /execute_now: false/i);
  assert.match(prompt, /execute_now: true/i);
  assert.match(prompt, /while you keep going, and move straight on to the next item/i);
  assert.match(prompt, /that's everything/i);
  assert.match(
    prompt,
    /Never bring up a pending item or ask a question unasked when wrapping up or in the same turn/i,
  );
  assert.match(prompt, /plain, everyday words/i);
});

test('voice prompts cover dismissal persistence, stop phrases, opening tone, and live voice propagation', () => {
  const brief =
    'Noon brief.\n' +
    'Item 1: ' +
    'details '.repeat(320) +
    'Final bullet about a pending delivery question.';
  assert.ok(brief.length > 2_500);
  const resolved = resolveScheduledOpening(
    {
      status: 'answered',
      chatId: 'chat-1',
      botId: 'bot-1',
      trigger: 'schedule',
      reason: brief.slice(0, 120),
    },
    'chat-1',
    'bot-1',
    brief,
  );
  assert.equal(resolved, brief);

  const bounded = resolveScheduledOpening(
    {
      status: 'answered',
      chatId: 'chat-1',
      botId: 'bot-1',
      trigger: 'schedule',
      reason: 'Start ' + 'word '.repeat(20) + 'finalword',
    },
    'chat-1',
    'bot-1',
    null,
    30,
  );
  assert.ok(bounded && bounded.length <= 30);
  assert.equal(bounded?.endsWith('wor'), false);

  const opening = openingPrompt({
    engine: 'fish-realtime',
    model: 'realtime-1-mini',
    voice: 'reese',
    botName: 'Assistant',
    personName: 'Alex',
    systemPrompt: '',
    opening: brief,
    openingKind: 'briefing',
    language: 'en',
    apiKey: null,
    providerConfig: {},
  });
  assert.match(opening, /never say awkward meta lines/i);
  assert.match(opening, /Hi Alex, got a few minutes for your briefing\?/);

  const rules = callSystemPrompt('Base.', brief, 'briefing');
  assert.match(rules, /stop reminding me/i);
  assert.match(rules, /that's everything/i);
  assert.match(rules, /confirm clearly what you captured in one short sentence/i);
  assert.match(rules, /include today's upcoming appointments or meetings/i);
  assert.match(rules, /summarised in chat and carried out right after hangup/i);

  assert.match(BOTROOM_ACT_TOOL.description, /strictly read-only and non-blocking/i);
  assert.match(
    BOTROOM_ACT_TOOL.description,
    /immediately move on to the next topic without waiting/i,
  );
  assert.match(
    BOTROOM_ACT_TOOL.description,
    /summarised in chat and executed automatically right after hangup/i,
  );
  assert.match(END_CALL_TOOL.description, /never raise a new pending item or question/i);
  assert.equal(DEFAULT_TOOL_CALL_TIMEOUT_MS, 300_000);

  const autoFishUpdate = buildOpenAiCompatibleSessionUpdate(
    'fish-realtime',
    {
      engine: 'fish-realtime',
      model: 'realtime-1-mini',
      voice: '1c8ce946e6c847e6a3b32a88cce2a1e4',
      botName: 'Assistant',
      personName: 'Alex',
      systemPrompt: 'Base.',
      language: 'auto',
      apiKey: 'k',
      providerConfig: {},
    },
    'realtime-1-mini',
  ) as {
    session: {
      audio: { input: { transcription: { language: string } } };
      fish: { language: string };
    };
  };
  assert.equal(autoFishUpdate.session.audio.input.transcription.language, 'en');
  assert.equal(autoFishUpdate.session.fish.language, 'en');

  const emptyFishUpdate = buildOpenAiCompatibleSessionUpdate(
    'fish-realtime',
    {
      engine: 'fish-realtime',
      model: 'realtime-1-mini',
      voice: '1c8ce946e6c847e6a3b32a88cce2a1e4',
      botName: 'Assistant',
      personName: 'Alex',
      systemPrompt: 'Base.',
      language: '',
      apiKey: 'k',
      providerConfig: {},
    },
    'realtime-1-mini',
  ) as {
    session: {
      audio: { input: { transcription: { language: string } } };
      fish: { language: string };
    };
  };
  assert.equal(emptyFishUpdate.session.audio.input.transcription.language, 'en');
  assert.equal(emptyFishUpdate.session.fish.language, 'en');

  const frenchFishUpdate = buildOpenAiCompatibleSessionUpdate(
    'fish-realtime',
    {
      engine: 'fish-realtime',
      model: 'realtime-1-mini',
      voice: '1c8ce946e6c847e6a3b32a88cce2a1e4',
      botName: 'Assistant',
      personName: 'Alex',
      systemPrompt: 'Base.',
      language: 'fr-FR',
      apiKey: 'k',
      providerConfig: {},
    },
    'realtime-1-mini',
  ) as {
    session: {
      audio: { input: { transcription: { language: string } } };
      fish: { language: string };
    };
  };
  assert.equal(frenchFishUpdate.session.audio.input.transcription.language, 'fr');
  assert.equal(frenchFishUpdate.session.fish.language, 'fr-FR');

  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE runs (id TEXT PRIMARY KEY, requestId TEXT NOT NULL)');
  db.prepare('INSERT INTO runs VALUES (?, ?)').run('run-voice', 'voice_abc');
  db.prepare('INSERT INTO runs VALUES (?, ?)').run('run-chat', 'req-123');

  assert.equal(
    isVoiceCallRun({ id: 'run-voice', rootRunId: 'run-voice', requestId: 'voice_abc' }, db),
    true,
  );
  assert.equal(
    isVoiceCallRun({ id: 'run-child', rootRunId: 'run-voice', requestId: 'delegate-42' }, db),
    true,
  );
  assert.equal(
    isVoiceCallRun({ id: 'run-bg', rootRunId: 'run-voice', requestId: 'delegate-task-42' }, db),
    false,
  );
  assert.equal(
    isVoiceCallRun({ id: 'run-other', rootRunId: 'run-chat', requestId: 'delegate-43' }, db),
    false,
  );

  const withSection = withVoiceCallSection([{ role: 'system', sections: {} }], true);
  const voiceBlock = String(withSection[0]?.sections?.voice_call ?? '');
  assert.match(voiceBlock, /at most 2 tool rounds/);
  assert.match(voiceBlock, /Never call result_read to paginate/);
  assert.match(voiceBlock, /read today and tomorrow only/);
  assert.match(voiceBlock, /2 to 5 short, spoken-ready plain sentences/);
  assert.match(voiceBlock, /usage_cap/);
  assert.match(voiceBlock, /cloud_acquire/);
  assert.match(voiceBlock, /sequential --help/);
  assert.match(voiceBlock, /summarised and handled after hangup/);
});

test('buildVoiceToolPrompt grounds drifted bridge requests with the caller verbatim transcript', () => {
  assert.equal(buildVoiceToolPrompt('Check my calendar', null), 'Check my calendar');
  assert.equal(buildVoiceToolPrompt('Check my calendar', 'check my calendar'), 'Check my calendar');
  const grounded = buildVoiceToolPrompt(
    'Check Home Assistant for the current status of the house at 2 Example Lane',
    'How is the week going after the holiday? Can you catch me up?',
  );
  assert.match(grounded, /How is the week going after the holiday\? Can you catch me up\?/);
  assert.match(grounded, /Check Home Assistant for the current status/);
  assert.match(grounded, /ignore the drifted summary/);
  assert.match(grounded, /Do only the part named in the voice bridge summary/);
});

test('fish-realtime driver waits briefly for late input transcription and passes callerTranscript to onToolCall', async (t) => {
  const upstream = new WebSocketServer({ noServer: true });
  const server = http.createServer();
  t.after(() => server.close());
  t.after(() => upstream.close());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;

  let capturedCall: { request: string; callerTranscript?: string } | null = null;
  server.on('upgrade', (req, socket, head) => {
    upstream.handleUpgrade(req, socket, head, (client) => {
      client.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf8')) as { type?: string };
        if (msg.type === 'session.update') {
          client.send(JSON.stringify({ type: 'session.updated' }));
          setTimeout(() => {
            client.send(JSON.stringify({ type: 'input_audio_buffer.speech_started' }));
            client.send(JSON.stringify({ type: 'input_audio_buffer.speech_stopped' }));
            client.send(
              JSON.stringify({
                type: 'response.function_call_arguments.done',
                call_id: 'call_late_tx',
                name: 'botroom_act',
                arguments: JSON.stringify({
                  request: 'Check Home Assistant for an unrelated address',
                  status_label: 'Checking status',
                }),
              }),
            );
            setTimeout(() => {
              client.send(
                JSON.stringify({
                  type: 'conversation.item.input_audio_transcription.completed',
                  transcript: 'Catch me up on my week starting tomorrow',
                }),
              );
            }, 60);
          }, 20);
        }
      });
    });
  });

  let resolveTool!: () => void;
  const toolCalled = new Promise<void>((resolve) => {
    resolveTool = resolve;
  });

  const driver = createOpenAiCompatibleRealtimeDriver(
    'fish-realtime',
    {
      engine: 'fish-realtime',
      model: 'realtime-1-mini',
      voice: '1c8ce946e6c847e6a3b32a88cce2a1e4',
      botName: 'PA',
      personName: 'Alex',
      systemPrompt: 'Base.',
      language: 'en',
      apiKey: 'fake-key',
      providerConfig: {},
    },
    {
      onReady: () => {},
      onPhase: () => {},
      onAudioOut: () => {},
      onAudioClear: () => {},
      onAudioDone: () => {},
      onUserTranscript: () => {},
      onAssistantTranscript: () => {},
      onToolStatus: () => {},
      onToolCall: async (call) => {
        capturedCall = { request: call.request, callerTranscript: call.callerTranscript };
        resolveTool();
        return 'Week summary ready.';
      },
      onError: () => {},
    },
    (_url, headers) => new WebSocket(`ws://127.0.0.1:${port}`, { headers }),
  );
  t.after(() => driver.close());
  await driver.connect();
  await toolCalled;
  assert.deepEqual(capturedCall, {
    request: 'Check Home Assistant for an unrelated address',
    callerTranscript: 'Catch me up on my week starting tomorrow',
  });
});

test('Gemini Live passes caller transcript to botroom_act and voice prompt covers misunderstanding recovery', async (t) => {
  const upstream = new WebSocketServer({ noServer: true });
  const server = http.createServer();
  t.after(() => server.close());
  t.after(() => upstream.close());
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;

  server.on('upgrade', (req, socket, head) => {
    upstream.handleUpgrade(req, socket, head, (client) => {
      client.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf8')) as { setup?: unknown };
        if (!msg.setup) return;
        client.send(JSON.stringify({ setupComplete: {} }));
        client.send(
          JSON.stringify({
            serverContent: {
              inputTranscription: { text: 'Catch me up on my week starting tomorrow' },
            },
          }),
        );
        client.send(
          JSON.stringify({
            toolCall: {
              functionCalls: [
                {
                  id: 'gem_1',
                  name: 'botroom_act',
                  args: {
                    request: 'Check Home Assistant for an unrelated house',
                    status_label: 'Checking',
                  },
                },
              ],
            },
          }),
        );
      });
    });
  });

  let captured: { request: string; callerTranscript?: string } | null = null;
  let resolveTool!: () => void;
  const toolCalled = new Promise<void>((resolve) => {
    resolveTool = resolve;
  });

  const driver = createGeminiLiveDriver(
    {
      engine: 'gemini-live',
      model: 'gemini-3.8-live',
      voice: 'Puck',
      botName: 'PA',
      personName: 'Alex',
      systemPrompt: 'Base.',
      language: 'en',
      apiKey: 'gem-key',
      providerConfig: {},
    },
    {
      onReady: () => {},
      onPhase: () => {},
      onAudioOut: () => {},
      onAudioClear: () => {},
      onAudioDone: () => {},
      onUserTranscript: () => {},
      onAssistantTranscript: () => {},
      onToolStatus: () => {},
      onToolCall: async (call) => {
        captured = { request: call.request, callerTranscript: call.callerTranscript };
        resolveTool();
        return 'Week summary ready.';
      },
      onError: () => {},
    },
    () => new WebSocket(`ws://127.0.0.1:${port}`),
  );
  t.after(() => driver.close());
  await driver.connect();
  await toolCalled;
  assert.deepEqual(captured, {
    request: 'Check Home Assistant for an unrelated house',
    callerTranscript: 'Catch me up on my week starting tomorrow',
  });

  const { prompt } = await buildVoiceSystemPrompt(
    {
      store: {
        chat: () => ({ id: 'chat-1', botId: 'bot-pa' }),
        bot: () => ({ id: 'bot-pa', name: 'PA' }),
      },
      transcript: async () => ({ entries: [] }),
      submit: async () => ({ id: '1', wait: async () => {} }),
      monitor: async () => ({}),
    },
    ACCOUNT,
    'chat-1',
    'bot-pa',
  );
  assert.match(prompt, /what are you talking about\?/i);
  assert.match(prompt, /never repeat the wrong answer/i);

  const openaiUpdate = buildOpenAiCompatibleSessionUpdate(
    'openai-live',
    {
      engine: 'openai-live',
      model: 'gpt-realtime-2.1',
      voice: 'marin',
      botName: 'PA',
      personName: 'Alex',
      systemPrompt: 'Base.',
      language: 'auto',
      apiKey: 'k',
      providerConfig: {},
    },
    'gpt-realtime-2.1',
  ) as {
    session: {
      type: string;
      model: string;
      output_modalities: string[];
      voice?: string;
      audio: {
        input: {
          format: { type: string; rate: number };
          transcription: { model: string; language: string };
          turn_detection: { type: string };
        };
        output: { format: { type: string; rate: number }; voice: string };
      };
    };
  };
  assert.equal(openaiUpdate.session.type, 'realtime');
  assert.equal(openaiUpdate.session.model, 'gpt-realtime-2.1');
  assert.deepEqual(openaiUpdate.session.output_modalities, ['audio']);
  assert.equal(openaiUpdate.session.voice, undefined);
  assert.equal(openaiUpdate.session.audio.input.format.rate, 24_000);
  assert.equal(openaiUpdate.session.audio.input.transcription.model, 'gpt-4o-transcribe');
  assert.equal(openaiUpdate.session.audio.input.transcription.language, 'en');
  assert.equal(openaiUpdate.session.audio.output.voice, 'marin');
});
