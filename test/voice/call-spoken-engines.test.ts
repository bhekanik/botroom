import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test, { type TestContext } from 'node:test';
import { decode, encode } from '@msgpack/msgpack';
import { WebSocket } from 'ws';
import {
  createFishDuplexDriver,
  createOpenAiCompatibleRealtimeDriver,
  createStreamingCascadeDriver,
  type RealtimeCallbacks,
  type RealtimeSessionConfig,
  type Voice,
} from '../../server/voice/index.ts';
import { fake } from '../support/fake.ts';

const config: RealtimeSessionConfig = {
  engine: 'test',
  model: 'test',
  voice: 'voice-1',
  botName: 'PA',
  personName: 'Alex',
  systemPrompt: 'Be helpful.',
  opening: 'Passport renewal is due today.',
  openingKind: 'briefing',
  language: 'en',
  apiKey: 'test-key',
  providerConfig: {},
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

function recorder() {
  const seen = {
    assistant: [] as string[],
    ended: [] as string[],
    spoken: [] as AbortSignal[],
    errors: [] as string[],
  };
  const callbacks: RealtimeCallbacks = {
    onReady() {},
    onPhase() {},
    onAudioOut() {},
    onAudioClear() {},
    onAudioDone() {},
    onUserTranscript() {},
    onAssistantTranscript: (text, final) => {
      if (final) seen.assistant.push(text);
    },
    onToolStatus() {},
    onToolCall: async () => '',
    onTurnSpoken: (turn) => seen.spoken.push(turn),
    onEndCall: (reason) => seen.ended.push(reason ?? ''),
    onError: (message) => seen.errors.push(message),
  };
  return { seen, callbacks };
}

async function fishCall(t: TestContext) {
  const { seen, callbacks } = recorder();
  const socket = Object.assign(new EventEmitter(), {
    readyState: WebSocket.OPEN,
    send(data: unknown) {
      if ((decode(data as Buffer) as { type?: string }).type === 'session.start')
        queueMicrotask(() => receive({ type: 'session.started' }));
    },
    close() {},
    terminate() {},
  });
  const receive = (event: Record<string, unknown>) =>
    socket.emit('message', Buffer.from(encode(event)));
  const turns: AbortSignal[] = [];
  const driver = createFishDuplexDriver(
    config,
    callbacks,
    async (_text, _onDelta, signal) => {
      turns.push(signal);
      return 'Okay, bye!';
    },
    () => {
      queueMicrotask(() => socket.emit('open'));
      return socket as unknown as WebSocket;
    },
  );
  t.after(() => driver.close());
  await driver.connect();
  const say = async (turnId: string, text: string) => {
    receive({ type: 'turn.committed', turn_id: turnId, text });
    await settle();
  };
  return { seen, turns, driver, receive, say };
}

test('Fish ends the call after a full goodbye and not after an interrupted one', async (t) => {
  const interrupted = await fishCall(t);
  await interrupted.say('t1', "No, that's all, thanks. Bye.");
  interrupted.receive({ type: 'reply.interrupted', reply_id: 'r-t1' });
  interrupted.receive({ type: 'reply.done', reply_id: 'r-t1', heard_text: 'Okay' });
  assert.deepEqual(interrupted.seen.ended, []);
  assert.deepEqual(interrupted.seen.spoken, []);

  await interrupted.say('t2', 'Wait, what about Monday?');
  interrupted.receive({ type: 'reply.done', reply_id: 'r-t2' });
  assert.deepEqual(interrupted.seen.ended, []);
  assert.deepEqual(interrupted.seen.spoken, [interrupted.turns[1]]);

  const cancelled = await fishCall(t);
  await cancelled.say('t1', 'Bye.');
  cancelled.receive({ type: 'reply.done', reply_id: 'r-t1', status: 'interrupted' });
  assert.deepEqual(cancelled.seen.ended, []);

  const complete = await fishCall(t);
  await complete.say('t1', "No, that's all, thanks. Bye.");
  complete.receive({ type: 'reply.done', reply_id: 'r-t1', heard_text: 'Okay, bye!' });
  assert.equal(complete.seen.ended.length, 1);
  assert.deepEqual(complete.seen.spoken, [complete.turns[0]]);
});

test('the cascade records its greeting and reports only replies it finished speaking', async (t) => {
  const { seen, callbacks } = recorder();
  let speechFails = false;
  const voice = fake<Voice>({
    settings: () => ({}),
    providerConfig: () => ({}),
    speak: async () => {
      if (speechFails) throw new Error('Speech failed.');
      return { bytes: Buffer.alloc(0) };
    },
    transcribe: async () => ({ text: 'Yes.' }),
  });
  const turns: AbortSignal[] = [];
  const driver = createStreamingCascadeDriver({
    voice,
    account: 'owner',
    config: { ...config, providerConfig: { sttStream: 'configured', ttsStream: 'configured' } },
    callbacks,
    runTurn: async (_text, _onDelta, signal) => {
      turns.push(signal);
      return 'Your passport is due today.';
    },
  });
  t.after(() => driver.close());
  await driver.connect();
  await settle();
  assert.match(seen.assistant[0]!, /Hi Alex, I've got your briefing ready/);

  const speakAloud = async () => {
    driver.sendAudio(Buffer.alloc(40_000, 0x40));
    driver.commit();
    await settle();
  };
  await speakAloud();
  assert.equal(seen.assistant[1], 'Your passport is due today.');
  assert.deepEqual(seen.spoken, turns);

  speechFails = true;
  await speakAloud();
  assert.equal(turns.length, 2);
  assert.equal(seen.spoken.length, 1);
  assert.deepEqual(seen.errors, ['Speech failed.']);
});

test('OpenAI keeps the call open and repeats a lookup answer when the caller speaks over it', async (t) => {
  const { seen, callbacks } = recorder();
  const sent: Array<{ type?: string; item?: { content?: Array<{ text?: string }> } }> = [];
  const heard: string[] = [];
  const socket = Object.assign(new EventEmitter(), {
    readyState: WebSocket.OPEN,
    send(data: unknown) {
      const message = JSON.parse(String(data)) as (typeof sent)[number];
      sent.push(message);
      if (message.type === 'session.update')
        queueMicrotask(() => receive({ type: 'session.updated' }));
    },
    close() {},
    terminate() {},
  });
  const receive = (event: Record<string, unknown>) =>
    socket.emit('message', Buffer.from(JSON.stringify(event)));
  const speech = {
    type: 'response.output_audio.delta',
    delta: Buffer.alloc(9_600).toString('base64'),
  };
  const callTool = (name: string, callId: string, args: Record<string, unknown>) =>
    receive({
      type: 'response.function_call_arguments.done',
      name,
      call_id: callId,
      arguments: JSON.stringify(args),
    });
  const answers = () =>
    sent.filter((message) => /Invoice paid/.test(message.item?.content?.[0]?.text ?? '')).length;

  const driver = createOpenAiCompatibleRealtimeDriver(
    'openai-live',
    config,
    {
      ...callbacks,
      onToolCall: async () => 'Invoice paid.',
      onLookupsSpoken: (ids) => heard.push(...ids),
    },
    () => {
      queueMicrotask(() => socket.emit('open'));
      return socket as unknown as WebSocket;
    },
  );
  t.after(() => driver.close());
  await driver.connect();

  callTool('botroom_act', 'lookup-1', { request: 'Check the invoice' });
  await settle();
  receive({ type: 'response.created' });
  receive({ type: 'response.done', response: { status: 'completed' } });
  await settle();
  assert.equal(answers(), 1);

  receive({ type: 'response.created' });
  receive(speech);
  callTool('end_call', 'end-1', { reason: 'Said goodbye' });
  receive({ type: 'input_audio_buffer.speech_started' });
  receive({ type: 'response.done', response: { status: 'cancelled' } });
  await new Promise((resolve) => setTimeout(resolve, 450));
  assert.deepEqual(seen.ended, []);
  assert.deepEqual(heard, []);
  assert.equal(answers(), 2);

  receive({ type: 'input_audio_buffer.speech_stopped' });
  receive({ type: 'response.created' });
  receive(speech);
  receive({ type: 'response.done', response: { status: 'completed' } });
  callTool('end_call', 'end-2', { reason: 'Said goodbye' });
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.deepEqual(seen.ended, ['Said goodbye']);
  driver.close();
  assert.deepEqual(heard, ['lookup-1']);
});
