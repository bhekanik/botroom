import { rowsForView } from '@/chat/view-rows';
import { withoutChatScope } from '@/live/state';
import { buildTranscript } from '@/transcript/transcript';
import { type Row } from '@/transcript/transcript-rows';
import { snapshot, BOT, CHAT } from '../workspace/harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));

const opts = { chatId: 'here', resumedSetup: false };

test.each(['default', 'nerd'] as const)(
  'group threads keep replies, request cards and live output without generated inputs in %s view',
  (view) => {
    const at = Date.parse('2026-11-01T10:00:00Z');
    const prompt = 'Group "Garden"\nSince your last turn:\n[Sam → you] Check the forecast.';
    const saved = {
      entries: [
        { id: 1, model: [{ role: 'user', content: prompt, timestamp: at }] },
        { id: 2, model: [{ role: 'assistant', content: 'Rain is due.', timestamp: at + 1 }] },
        {
          id: 3,
          kind: 'botroom.input',
          data: { runId: 'run-1' },
          model: [{ role: 'user', content: prompt, timestamp: at + 2 }],
        },
      ],
      docs: {
        'pi.live': {
          generation: { message: { content: [{ type: 'text', text: 'Checking again.' }] } },
        },
      },
    };
    const project = (groupId: string | null) => {
      const state = snapshot({
        chats: [{ ...CHAT, groupId, busy: true }],
        view: saved,
        approvals: [{ id: 'waiting', jobId: 'j', status: 'pending', created: at + 3, payload: {} }],
      });
      return rowsForView(buildTranscript(state, CHAT.id, BOT.id, null), state, view, opts);
    };
    expect(project('group').filter((row) => row.kind !== 'day')).toMatchObject([
      { kind: 'bot', text: 'Rain is due.' },
      { kind: 'card', card: { kind: 'approval', id: 'waiting' } },
      { kind: 'live', text: 'Checking again.' },
    ]);
    expect(project(null).filter((row) => row.kind === 'user')).toMatchObject([
      { text: prompt },
      { text: prompt },
    ]);
  },
);

test('a group thread skips date separators that only held generated prompts', () => {
  const state = snapshot({
    chats: [{ ...CHAT, groupId: 'garden', busy: true }],
    view: {
      entries: [
        {
          id: 1,
          model: [
            { role: 'user', content: 'Group input', timestamp: Date.parse('2026-11-01T10:00:00Z') },
          ],
        },
        {
          id: 2,
          model: [
            { role: 'user', content: 'Group input', timestamp: Date.parse('2026-11-02T10:00:00Z') },
          ],
        },
      ],
    },
  });
  const rows = buildTranscript(state, CHAT.id, BOT.id, null);
  expect(rows.filter((row) => row.kind === 'day')).toHaveLength(2);
  expect(rowsForView(rows, state, 'default', opts)).toEqual([]);
});

test('a card that timed out stays while its task still waits, and does not follow the person into another waiting chat', () => {
  const chat = (id: string, busy: boolean) => ({
    id,
    botId: 'bot',
    title: 'x',
    parentId: null,
    created: '2026-11-01T00:00:00Z',
    busy,
  });
  const timedOut = (busy: boolean) => ({
    chats: [chat('here', busy), chat('other', true)],
    approvals: [
      {
        id: 'late',
        jobId: 'j',
        workerId: 'w',
        status: 'expired',
        created: 1,
        fingerprint: 'f',
        payload: { kind: 'shell', details: {} },
      },
    ],
  });
  const cards = (state: ReturnType<typeof snapshot>, chatId: string) =>
    rowsForView(buildTranscript(state, chatId, 'bot', null), state, 'default', {
      ...opts,
      chatId,
    }).flatMap((row) => (row.kind === 'card' ? [row.card] : []));
  const waiting = snapshot(timedOut(true));
  expect(cards(waiting, 'here')).toEqual([{ kind: 'approval', id: 'late' }]);
  expect(cards(snapshot(timedOut(false)), 'here')).toEqual([]);
  expect(cards(withoutChatScope(waiting), 'other')).toEqual([]);
});

test('in a group chat, a teammate exchange shows no bot, request, reply or link', () => {
  const workspace = snapshot({
    bots: [BOT, { id: 'pa', name: 'PA' }],
    chats: [
      {
        id: 'here',
        botId: 'bot',
        title: 'Garden',
        parentId: null,
        created: '2026-11-01T00:00:00Z',
        busy: false,
        groupId: 'group',
      },
    ],
  });
  const step = {
    id: 'first',
    exchange: {
      bot: 'pa',
      request: 'Find the price.',
      reply: 'It costs R80.',
      chatId: 'kid',
      taskId: null,
      failed: false,
      settled: true,
    },
    name: 'message_bot',
    label: 'Asking PA',
    status: 'Done' as const,
    args: {},
    output: '',
    images: [],
    childChatId: null,
    note: null,
    limitReached: false,
    search: null,
  };
  const row: Row = { kind: 'steps', key: 'steps', steps: [step], finished: true };
  expect(rowsForView([row], workspace, 'default', opts)[0]).toMatchObject({
    exchanges: [{ bot: null, request: null, reply: null, chatId: null }],
  });
});

test('the default view keeps an approved role change and drops a one-time approval', () => {
  const card = (id: string, payload: Record<string, unknown>) => ({
    id,
    chatId: CHAT.id,
    status: 'applied',
    created: 1,
    payload,
  });
  const state = snapshot({
    chats: [CHAT],
    policyCards: [
      card('role', {
        kind: 'preference',
        change: { botId: BOT.id, setting: 'responsibility', value: 'Keeps the books.' },
      }),
      card('once', { kind: 'job' }),
    ],
  });
  const rows = rowsForView(buildTranscript(state, CHAT.id, BOT.id, null), state, 'default', {
    ...opts,
    chatId: CHAT.id,
  });
  expect(rows.filter((row) => row.kind === 'card')).toMatchObject([{ card: { id: 'role' } }]);
});
