import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { Calls, EventBus } from '../../server/notifications/index.ts';
import { CALL_AUDIO_LOST_MS, CALL_NO_AUDIO_MS } from '../../server/notifications/call-liveness.ts';
import { CALL_OMITTED_MARKER } from '../../server/voice/index.ts';

const START = 1_800_000_000_000;

function world(t: TestContext, audioLostMs?: number) {
  const clock = { now: START };
  const db = new DatabaseSync(':memory:');
  const calls = new Calls({ db, bus: new EventBus(), now: () => clock.now, audioLostMs });
  t.after(() => {
    calls.close();
    db.close();
  });
  const input = { account: 'owner', botId: 'pa', botName: 'PA', chatId: 'chat-1' };
  const answer = () => {
    const started = calls.startUserCall(input);
    assert.ok('call' in started);
    return started.call.id;
  };
  return { clock, calls, input, answer };
}

test('a call that lost its audio stops blocking new calls after the grace period', (t) => {
  const { clock, calls, input, answer } = world(t);
  const dropped = answer();
  calls.liveness.attached(dropped);
  clock.now += 3 * CALL_NO_AUDIO_MS;
  assert.equal(calls.active('owner')?.id, dropped, 'a long call with audio stays open');

  const lostAt = clock.now;
  calls.liveness.detached('owner', dropped, false);
  clock.now += CALL_AUDIO_LOST_MS - 1;
  assert.ok('conflict' in calls.startUserCall(input));
  calls.liveness.attached(dropped);
  clock.now += CALL_AUDIO_LOST_MS;
  assert.equal(calls.active('owner')?.id, dropped, 'audio that comes back keeps the call');

  calls.liveness.detached('owner', dropped, false);
  clock.now += CALL_AUDIO_LOST_MS;
  assert.ok('call' in calls.startUserCall(input));
  const ended = calls.read('owner', dropped)!;
  assert.equal(ended.endReason, 'failed');
  assert.equal(ended.endedAt, lostAt + CALL_AUDIO_LOST_MS - 1 + CALL_AUDIO_LOST_MS);
});

test('a hangup without an end request is recorded as completed by the timer', async (t) => {
  const { clock, calls, answer } = world(t, 20);
  const callId = answer();
  calls.liveness.attached(callId);
  calls.liveness.detached('owner', callId, true);
  clock.now += 20;
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(calls.read('owner', callId)?.endReason, 'completed');
});

test('a call that never had live audio expires after an hour', (t) => {
  const { clock, calls, answer } = world(t);
  const callId = answer();
  clock.now += CALL_NO_AUDIO_MS - 1;
  assert.equal(calls.active('owner')?.id, callId);
  clock.now += 1;
  assert.equal(calls.active('owner'), null);
  assert.equal(calls.read('owner', callId)?.endReason, 'failed');
});

test('a call without a call row keeps one record from its first turn to hangup', (t) => {
  const { calls, input } = world(t);
  const turns = [{ role: 'user' as const, text: 'Hello', at: START }];
  const save = (callId: string | null, endedAt: number, inProgress: boolean) =>
    calls.saveTranscript({
      ...input,
      callId,
      engine: 'openai-live',
      startedAt: START,
      endedAt,
      turns,
      inProgress,
    });
  const callId = save(null, START + 1_000, true);
  assert.equal(calls.read('owner', callId)?.endReason, 'failed');
  turns.push({ role: 'user', text: 'Goodbye', at: START + 9_000 });
  assert.equal(save(callId, START + 9_000, false), callId);
  const saved = calls.readDetail('owner', callId)!;
  assert.equal(saved.call.endReason, 'completed');
  assert.equal(saved.call.durationSec, 9);
  assert.equal(saved.transcript.length, 2);
  assert.equal(calls.recentForBot('owner', 'pa').length, 1);
});

test('saving a transcript never changes how a real call ended', (t) => {
  const { calls, input, answer } = world(t);
  const callId = answer();
  const save = (inProgress: boolean) =>
    calls.saveTranscript({
      ...input,
      callId,
      engine: 'openai-live',
      startedAt: START,
      endedAt: START + 5_000,
      turns: [{ role: 'user', text: 'Hello', at: START }],
      inProgress,
    });
  save(true);
  assert.equal(calls.read('owner', callId)?.status, 'answered');
  assert.equal(calls.read('owner', callId)?.endReason, null);
  calls.end('owner', callId, 'failed');
  save(false);
  assert.equal(calls.read('owner', callId)?.endReason, 'failed');
});

test('a long stored transcript keeps both ends of the call', (t) => {
  const { calls, input, answer } = world(t);
  const callId = answer();
  calls.saveTranscript({
    ...input,
    callId,
    engine: 'openai-live',
    startedAt: START,
    turns: Array.from({ length: 300 }, (_, index) => ({
      role: 'user' as const,
      text: `Turn ${index} ${'x'.repeat(1_000)}`,
      at: START + index,
    })),
  });
  const { transcript } = calls.readDetail('owner', callId)!;
  assert.match(transcript[0]!.text, /^Turn 0 /);
  assert.match(transcript.at(-1)!.text, /^Turn 299 /);
  assert.equal(transcript.filter((turn) => turn.text === CALL_OMITTED_MARKER).length, 1);
});
