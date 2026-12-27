import { warmTargets } from '@/app/use-warm-desks';
import { BOT, CHAT, snapshot } from '../workspace/harness';

const access = (more: Record<string, boolean> = {}) => ({
  mine: true,
  owner: null,
  sharedWith: [],
  limited: false,
  groupOnly: false,
  ...more,
});
const bot = (id: string, more?: Record<string, boolean>) => ({
  ...BOT,
  id,
  access: access(more),
});
const desk = (botId: string) => ({ ...CHAT, id: `desk-${botId}`, botId, kind: 'desk' });

test('warming takes roster desks in order and skips the open chat, shared-only bots and the cap', () => {
  const state = snapshot({
    bots: [
      bot('a'),
      bot('limited', { limited: true }),
      bot('group', { groupOnly: true }),
      bot('b'),
      bot('c'),
      bot('d'),
    ],
    chats: ['a', 'limited', 'group', 'b', 'c', 'd'].map(desk),
  });

  expect(warmTargets(state, 'desk-b', 2)).toEqual(['desk-a', 'desk-c']);
});

test('a bot with no desk yet is not warmed', () => {
  const state = snapshot({ bots: [bot('a'), bot('b')], chats: [desk('b')] });

  expect(warmTargets(state, null)).toEqual(['desk-b']);
});

test('warming puts unread and waiting desks ahead of idle bots', () => {
  const state = snapshot({
    bots: [bot('a'), bot('b'), bot('c'), bot('d')],
    chats: ['a', 'b', 'c', 'd'].map(desk),
    attention: {
      context: 'ctx',
      count: 2,
      chats: [
        {
          chatId: 'desk-c',
          botId: 'c',
          unread: 3,
          replies: 3,
          failures: 0,
          pending: 0,
          actionable: 0,
        },
        {
          chatId: 'desk-d',
          botId: 'd',
          unread: 0,
          replies: 0,
          failures: 0,
          pending: 1,
          actionable: 1,
        },
      ],
      items: [],
      received: [],
      unread: [],
    },
  });

  expect(warmTargets(state, null, 3)).toEqual(['desk-c', 'desk-d', 'desk-a']);
  expect(warmTargets(state, 'desk-c', 2)).toEqual(['desk-d', 'desk-a']);
});
