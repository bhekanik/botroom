import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { buildOpenAiCompatibleSessionUpdate } from '../../server/voice/realtime/openai-session.ts';
import { buildVoiceSystemPrompt } from '../../server/voice/realtime/call-context.ts';
import { isExplicitCallerHangup } from '../../server/voice/realtime/caller-hangup.ts';
import { Calls, EventBus } from '../../server/notifications/index.ts';

test('OpenAI Realtime session enables near-field noise reduction and calm VAD', () => {
  const payload = buildOpenAiCompatibleSessionUpdate(
    'openai-live',
    {
      engine: 'openai-live',
      model: 'gpt-realtime-2.1',
      voice: 'marin',
      botName: 'PA',
      personName: 'Alex',
      systemPrompt: 'Helpful PA.',
      language: 'en-GB',
      apiKey: 'sk-test',
      providerConfig: {},
    },
    'gpt-realtime-2.1',
  );
  const session = payload.session as Record<string, unknown>;
  const audio = session.audio as Record<string, Record<string, unknown>>;
  const input = audio.input!;
  assert.deepEqual(input.noise_reduction, { type: 'near_field' });
  const vad = input.turn_detection as Record<string, unknown>;
  assert.equal(vad.type, 'server_vad');
  assert.ok(Number(vad.threshold) >= 0.6);
  assert.ok(Number(vad.silence_duration_ms) >= 800);
  assert.ok(Number(vad.prefix_padding_ms) >= 350);
});

test('voice system prompt guards against background music and song-lyrics refusal loops', async () => {
  const result = await buildVoiceSystemPrompt(
    {
      store: {
        bot: () => ({ id: 'bot-1', name: 'PA', instructions: 'Be concise.' }),
        bots: () => [{ id: 'bot-1', name: 'PA', instructions: 'Be concise.' }],
        chats: () => [],
      },
      transcript: async () => ({ entries: [] }),
    } as never,
    'owner@example.test',
    'chat-1',
    'bot-1',
  );
  assert.match(result.prompt, /background music|song lyrics/i);
  assert.match(result.prompt, /never recite, continue, or refuse song lyrics/i);
});

test('isExplicitCallerHangup matches explicit goodbyes and ignores negated hangup phrases', () => {
  assert.equal(isExplicitCallerHangup('You can hang up.'), true);
  assert.equal(isExplicitCallerHangup('Okay thanks, goodbye!'), true);
  assert.equal(isExplicitCallerHangup("That's everything, bye now"), true);
  assert.equal(isExplicitCallerHangup('Please end the call.'), true);
  assert.equal(isExplicitCallerHangup("Don't hang up yet, check my calendar first."), false);
  assert.equal(isExplicitCallerHangup('Before you hang up, what about tomorrow?'), false);
  assert.equal(isExplicitCallerHangup('Can you check if my parcel arrived?'), false);
});

test('Calls.readDetail exposes saved call transcripts and metadata while recentForBot stays compact', () => {
  const db = new DatabaseSync(':memory:');
  const bus = new EventBus();
  let now = 1_700_000_000_000;
  const calls = new Calls({ db, bus, now: () => now });
  const started = calls.startUserCall({
    account: 'owner',
    botId: 'bot-pa',
    botName: 'PA',
    chatId: 'chat-1',
  });
  assert.ok('call' in started);
  now += 95_000;
  calls.end('owner', started.call.id, 'completed');
  calls.saveTranscript({
    account: 'owner',
    callId: started.call.id,
    botId: 'bot-pa',
    botName: 'PA',
    chatId: 'chat-1',
    engine: 'openai-live',
    startedAt: started.call.createdAt,
    endedAt: now,
    turns: [
      {
        role: 'assistant',
        text: 'Hi Alex, got a few minutes for your briefing?',
        at: now - 90_000,
      },
      { role: 'user', text: 'Yes, go ahead.', at: now - 85_000 },
      { role: 'assistant', text: 'First up is your 19:00 calendar clash.', at: now - 80_000 },
    ],
  });

  const detail = calls.readDetail('owner', started.call.id);
  assert.ok(detail);
  assert.equal(detail.call.engine, 'openai-live');
  assert.equal(detail.call.durationSec, 95);
  assert.equal(detail.call.turnCount, 3);
  assert.equal(detail.call.hasTranscript, true);
  assert.equal(detail.transcript.length, 3);
  assert.equal(detail.transcript[1]?.role, 'user');
  assert.equal(detail.transcript[1]?.text, 'Yes, go ahead.');

  const list = calls.recentForBot('owner', 'bot-pa', 5);
  assert.equal(list.length, 1);
  assert.equal(list[0]?.hasTranscript, true);
  assert.equal(list[0]?.turnCount, 3);
  assert.equal('transcript' in (list[0] as Record<string, unknown>), false);

  calls.close();
  db.close();
});
