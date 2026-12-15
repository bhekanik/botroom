import { rowsForView } from '@/chat/view-rows';
import { buildTranscript, latestRows, splitTail } from '@/transcript/transcript';
import { snapshot } from '../workspace/harness';

const T_NOV26 = Date.parse('2026-11-26T12:04:39Z');
const T_DEC01 = Date.parse('2026-12-01T12:01:50Z');
const T_DEC09 = Date.parse('2026-12-09T18:00:00Z');
const T_DEC10_USER = Date.parse('2026-12-10T03:48:00Z');
const T_DEC10_BOT = Date.parse('2026-12-10T03:48:10Z');
const T_DEC10_LATER_WAKE = Date.parse('2026-12-10T04:00:00Z');

const say = (id: number, role: 'user' | 'assistant', content: string, at: number) => ({
  id,
  model: [{ role, content, timestamp: at }],
});

test('historical wake replies render chronologically with dates before newer conversation messages', () => {
  const rows = buildTranscript(
    snapshot({
      settings: { timezone: 'UTC', pageExpiryDays: null, callsOn: false },
      view: {
        entries: [
          say(10, 'user', 'track my corsair return', T_NOV26 - 3_600_000),
          say(11, 'assistant', 'Watching UPS now.', T_NOV26 - 3_590_000),
          say(20, 'user', 'cancel the corsair UPS stuff', T_DEC10_USER),
          say(
            21,
            'assistant',
            'The Corsair/UPS tracking schedule is already deleted.',
            T_DEC10_BOT,
          ),
        ],
        docs: {},
      },
      wakeResults: [
        'Change result for "Corsair return delivery status follow-up" · Waiting\nUPS changed.',
        'Change result for "Corsair return delivery watch" · Waiting\nUPS still denied.',
      ],
      wakeReplies: [
        'UPS tracking page changed, still Access Denied.',
        'UPS still returns Access Denied.',
      ],
      wakeResultIds: ['result-wake-1', 'result-wake-2'],
      wakeResultTimes: [T_NOV26, T_DEC01],
    }),
    'here',
    'bot',
    null,
  );

  const visible = rows.filter((row) => row.kind === 'user' || row.kind === 'bot');
  expect(visible.map((row) => row.text)).toEqual([
    'track my corsair return',
    'Watching UPS now.',
    'UPS tracking page changed, still Access Denied.',
    'UPS still returns Access Denied.',
    'cancel the corsair UPS stuff',
    'The Corsair/UPS tracking schedule is already deleted.',
  ]);
  const wakeRows = visible.filter((row) => row.kind === 'bot' && row.wake);
  expect(wakeRows).toHaveLength(2);
  expect(wakeRows[0]?.date?.iso).toBe('2026-11-26T12:04:39.000Z');
  expect(wakeRows[1]?.date?.iso).toBe('2026-12-01T12:01:50.000Z');
  expect(latestRows(rows).reply).toBe(visible.at(-1)?.key);
});

test('windowed transcripts omit wakes earlier than the loaded window and place wakes inside it', () => {
  const rows = buildTranscript(
    snapshot({
      settings: { timezone: 'UTC', pageExpiryDays: null, callsOn: false },
      view: {
        entries: [
          say(30, 'assistant', 'Tap Take control to sign in to Lovevery.', T_DEC09),
          say(40, 'user', 'cancel the corsair UPS stuff', T_DEC10_USER),
          say(
            41,
            'assistant',
            'The Corsair/UPS tracking schedule is already deleted.',
            T_DEC10_BOT,
          ),
        ],
        docs: {},
        window: {
          start: 30,
          total: 42,
          firstId: 30,
          lastId: 41,
          hasEarlier: true,
          hasLater: false,
        },
      },
      wakeResults: [
        'Change result for "Old" · Waiting\nOld.',
        'Change result for "Inside" · Waiting\nInside.',
      ],
      wakeReplies: ['Old Nov 26 UPS message.', 'Dec 9 evening wake inside window.'],
      wakeResultIds: ['result-wake-old', 'result-wake-inside'],
      wakeResultTimes: [T_NOV26, T_DEC09 + 60_000],
    }),
    'here',
    'bot',
    null,
  );

  const visible = rows.filter((row) => row.kind === 'user' || row.kind === 'bot');
  expect(visible.map((row) => row.text)).toEqual([
    'Tap Take control to sign in to Lovevery.',
    'Dec 9 evening wake inside window.',
    'cancel the corsair UPS stuff',
    'The Corsair/UPS tracking schedule is already deleted.',
  ]);
});

test('a later wake stays before pending cards in splitTail and does not steal latestRows or work summary', () => {
  const state = snapshot({
    settings: { timezone: 'UTC', pageExpiryDays: null, callsOn: false },
    view: {
      entries: [
        say(1, 'user', 'check my schedule', T_DEC10_USER),
        {
          id: 2,
          model: [
            {
              role: 'assistant',
              content: [{ type: 'toolCall', id: 'c1', name: 'manage_schedule', arguments: {} }],
              timestamp: T_DEC10_USER + 2_000,
            },
          ],
        },
        {
          id: 3,
          model: [
            {
              role: 'toolResult',
              toolCallId: 'c1',
              toolName: 'manage_schedule',
              content: [{ type: 'text', text: '{"schedules":[]}' }],
              timestamp: T_DEC10_USER + 3_000,
            },
          ],
        },
        say(4, 'assistant', 'No schedules left.', T_DEC10_BOT),
      ],
      docs: {},
    },
    approvals: [
      {
        id: 'pending-1',
        jobId: 'j1',
        status: 'pending',
        created: T_DEC10_LATER_WAKE + 1_000,
        payload: {},
      },
    ],
    wakeResults: ['Wake result for "Later check" · Needs you\nNeeds a decision.'],
    wakeReplies: ['A newer watch fired after the last reply.'],
    wakeResultIds: ['result-wake-later'],
    wakeResultTimes: [T_DEC10_LATER_WAKE],
  });

  const rows = buildTranscript(state, 'here', 'bot', null);
  expect(splitTail(rows).tail.map((row) => row.key)).toEqual(['approval-pending-1']);
  const replyRow = rows.find((row) => row.kind === 'bot' && row.text === 'No schedules left.');
  expect(latestRows(rows).reply).toBe(replyRow?.key);

  const nerd = rowsForView(rows, state, 'nerd', { chatId: 'here', resumedSetup: false });
  const workIndex = nerd.findIndex((row) => row.kind === 'work');
  const replyIndex = nerd.findIndex(
    (row) => row.kind === 'bot' && row.text === 'No schedules left.',
  );
  const wakeIndex = nerd.findIndex(
    (row) => row.kind === 'bot' && row.text === 'A newer watch fired after the last reply.',
  );
  expect(workIndex).toBeGreaterThan(-1);
  expect(workIndex).toBeLessThan(replyIndex);
  expect(replyIndex).toBeLessThan(wakeIndex);
  const workRow = nerd[workIndex];
  expect(workRow?.kind === 'work' ? workRow.summary : '').toContain('Worked for 10 s');
});
