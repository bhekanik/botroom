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
