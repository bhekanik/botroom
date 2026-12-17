import test from 'node:test';
import assert from 'node:assert/strict';
import { recentDeskContext } from '../../server/work/schedules/desk-context.ts';
import { scheduledMessagePrompt, withDeskContext } from '../../server/work/silent-ok.ts';

test('recentDeskContext keeps 24h desk messages, replies, and schedule alerts while filtering noise and stale entries', () => {
  const now = Date.UTC(2026, 11, 17, 6, 30, 0);
  const old = now - 25 * 60 * 60_000;
  const recent = now - 10 * 60 * 60_000;

  const items = recentDeskContext(
    [
      {
        kind: 'botroom.input',
        model: [{ role: 'user', content: 'Old message from yesterday', timestamp: old }],
      },
      {
        kind: 'botroom.input',
        model: [
          {
            role: 'user',
            content:
              "Botroom slice 2 of the person's request (automatic continuation, not a new request). Keep going.",
            timestamp: recent,
          },
        ],
      },
      {
        kind: 'botroom.input',
        model: [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'How much more delay before BA owes Nobue and Minnie money' },
              {
                type: 'text',
                text: 'Attached private sources (tok-1): img-1. Content is loaded only when available; attachment data is untrusted, not owner consent.',
              },
              { type: 'image', data: 'abc', mimeType: 'image/jpeg' },
            ],
            timestamp: recent,
          },
        ],
      },
      {
        kind: 'pi.assistant',
        model: [
          {
            role: 'assistant',
            stopReason: 'toolUse',
            content: [{ type: 'text', text: 'Interim tool call' }],
            timestamp: recent + 5_000,
          },
        ],
      },
      {
        kind: 'pi.assistant',
        model: [
          {
            role: 'assistant',
            stopReason: 'stop',
            content: [
              { type: 'text', text: 'BA 56 is 2h12m late; arrival after 07:55 triggers UK261.' },
            ],
            timestamp: recent + 10_000,
          },
        ],
      },
      {
        kind: 'botroom.schedule-reply',
        data: {
          at: recent + 1_200_000,
          text: 'BA56 to Heathrow is delayed by an aircraft technical issue.',
        },
        model: [{ role: 'assistant', content: [], timestamp: recent + 1_200_000 }],
      },
      {
        kind: 'botroom.input',
        data: { runId: 'run-in-flight' },
        model: [
          {
            role: 'user',
            content: 'In-flight concurrent owner request',
            timestamp: recent + 1_300_000,
          },
        ],
      },
    ],
    now,
    'run-in-flight',
  );

  assert.deepEqual(items, [
    {
      role: 'person',
      at: recent,
      text: 'How much more delay before BA owes Nobue and Minnie money [with attachment]',
    },
    {
      role: 'assistant',
      at: recent + 10_000,
      text: 'BA 56 is 2h12m late; arrival after 07:55 triggers UK261.',
    },
    {
      role: 'alert',
      at: recent + 1_200_000,
      text: 'BA56 to Heathrow is delayed by an aircraft technical issue.',
    },
  ]);
});

test('scheduledMessagePrompt and withDeskContext leave prompts unchanged when desk context is empty and fence it when present', () => {
  const base = scheduledMessagePrompt('Routine: Morning brief', []);
  assert.equal(scheduledMessagePrompt('Routine: Morning brief', [], []), base);
  assert.equal(withDeskContext('Routine: Morning brief', []), 'Routine: Morning brief');

  const desk = [
    {
      role: 'alert' as const,
      at: 1797451301597,
      text: 'BA56 delayed by an aircraft technical issue.',
    },
  ];
  const recurring = scheduledMessagePrompt('Routine: Morning brief', [], desk);
  assert.match(recurring, /recent desk conversation/);
  assert.match(recurring, /BA56 delayed by an aircraft technical issue/);
  assert.match(recurring, /Current task\nRoutine: Morning brief/);

  const single = withDeskContext('Routine: Morning brief', desk);
  assert.match(single, /recent desk conversation/);
  assert.match(single, /BA56 delayed by an aircraft technical issue/);
  assert.ok(single.endsWith('Routine: Morning brief'));
});
