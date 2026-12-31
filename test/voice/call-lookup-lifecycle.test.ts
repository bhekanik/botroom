import assert from 'node:assert/strict';
import test from 'node:test';
import {
  callerAskedForActionNow,
  isImmediateActionRequest,
} from '../../server/voice/realtime/action-authority.ts';
import {
  checkEndCallAgainstLookups,
  createBackgroundLookupQueue,
  type BackgroundLookupQueue,
} from '../../server/voice/realtime/background-lookups.ts';
import { isExplicitCallerHangup } from '../../server/voice/realtime/caller-hangup.ts';
import { createHangupTimer } from '../../server/voice/realtime/hangup-timer.ts';

function lookupQueue() {
  const clock = { now: 1_000 };
  const delivered: string[] = [];
  const spoken: string[] = [];
  const queue = createBackgroundLookupQueue(
    (text) => {
      delivered.push(text);
    },
    (ids) => {
      spoken.push(...ids);
    },
    () => clock.now,
  );
  queue.started('email', 'Checking email');
  queue.completed('email', 'The invoice is paid.');
  return { clock, delivered, spoken, queue };
}

test('a finished lookup blocks end_call until a full reply has played it to the caller', () => {
  const { clock, delivered, spoken, queue } = lookupQueue();
  assert.equal(queue.flush(true), true);
  assert.match(delivered[0]!, /The invoice is paid/);
  assert.equal(checkEndCallAgainstLookups(queue, true).blocked, true);
  assert.equal(checkEndCallAgainstLookups(queue, true).blocked, true);

  queue.replyStarted();
  queue.replyAudio();
  queue.replyFinished({ completed: true, remainingMs: 2_000 });
  assert.deepEqual(spoken, []);
  clock.now += 2_000;
  assert.equal(checkEndCallAgainstLookups(queue, false).blocked, false);
  assert.deepEqual(spoken, ['email']);
});

test('a reply that is interrupted, cancelled or silent keeps the lookup result', () => {
  const ends: Array<[string, (queue: BackgroundLookupQueue) => void]> = [
    [
      'caller speaks during the reply',
      (queue) => {
        queue.replyAudio();
        queue.interrupted();
      },
    ],
    [
      'caller speaks while the reply is still playing',
      (queue) => {
        queue.replyAudio();
        queue.replyFinished({ completed: true, remainingMs: 5_000 });
        queue.interrupted();
      },
    ],
    [
      'provider cancels the reply',
      (queue) => {
        queue.replyAudio();
        queue.replyFinished({ completed: false, remainingMs: 0 });
      },
    ],
    ['reply has no audio', (queue) => queue.replyFinished({ completed: true, remainingMs: 0 })],
  ];
  for (const [name, end] of ends) {
    const { delivered, spoken, queue } = lookupQueue();
    queue.flush(true);
    queue.replyStarted();
    end(queue);
    assert.equal(queue.hasUnreported(), true, name);
    assert.equal(queue.flush(true), true, name);
    assert.match(delivered[1]!, /The invoice is paid/, name);
    queue.close();
    assert.deepEqual(spoken, [], name);
  }
});

test('hangup waits for the goodbye to play and stops when the caller speaks again', async () => {
  const reasons: string[] = [];
  const onHangup = (reason: string) => {
    reasons.push(reason);
  };
  const cancelled = createHangupTimer(onHangup);
  cancelled.schedule('Said goodbye', false, 10);
  cancelled.cancel();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(reasons, []);

  const playing = createHangupTimer(onHangup);
  playing.schedule('Said goodbye', true, 1_000);
  assert.equal(
    playing.replyFinished({ spokeNow: true, spokeSinceUser: true, remainingMs: 40 }),
    true,
  );
  assert.deepEqual(reasons, []);
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.deepEqual(reasons, ['Said goodbye']);
});

test('only an explicit command to act now runs an action during the call', () => {
  for (const text of [
    'Send it right now.',
    'Book it now.',
    'Do that now.',
    'Okay, go ahead and send the reply.',
    'Go ahead and cancel it.',
    'Cancel the domain renewal right now.',
    'Can you turn the lights off now?',
  ])
    assert.equal(isImmediateActionRequest(text), true, text);

  for (const text of [
    "Don't send it now.",
    'Do not book it now.',
    'Not now.',
    'Hold off on sending that now.',
    'Wait, send it now? No.',
    'Do that later.',
    'Never mind, send it now.',
    'Stop.',
    "What's on now?",
    'What is happening right now?',
    'When is my meeting now?',
    'Check my email now.',
    'Find out what is open now.',
    'Is it booked now?',
    'Now, the next item.',
    'Send it to Sam.',
    'Can you handle that?',
    'Yes.',
    '',
  ])
    assert.equal(isImmediateActionRequest(text), false, text);
});

test('a plain yes only authorises an action the assistant offered to do now', () => {
  const turn = (role: 'user' | 'assistant', text: string) => ({ role, text, at: 1 });
  const offer = turn('assistant', 'Shall I send the reply now?');
  assert.equal(callerAskedForActionNow([offer, turn('user', 'Yes please.')], 'Yes please.'), true);
  assert.equal(
    callerAskedForActionNow(
      [turn('assistant', 'Shall I add that to the list?'), turn('user', 'Yes.')],
      'Yes.',
    ),
    false,
  );
  assert.equal(callerAskedForActionNow([offer, turn('user', "No, don't.")], "No, don't."), false);
  assert.equal(
    callerAskedForActionNow([turn('user', 'Send it now.')], 'Actually, wait.', 'Send it now.'),
    false,
  );
});

test('a goodbye may start with no, and no inside a request is not a goodbye', () => {
  for (const text of [
    "No, that's all, thanks. Bye.",
    'Nope, nothing else, goodbye!',
    "No thanks, that's everything. Talk to you later.",
  ])
    assert.equal(isExplicitCallerHangup(text), true, text);
  for (const text of [
    'No, I need the other one.',
    'There is no meeting, bye the way.',
    "No, don't hang up.",
    'No.',
  ])
    assert.equal(isExplicitCallerHangup(text), false, text);
});
