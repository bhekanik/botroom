import { screen } from '@testing-library/react';
import { botTalk } from '@/chat/bot-talk';
import { BotTalkRow } from '@/chat/BotTalkRow';
import { buildTranscript } from '@/transcript/transcript';
import { BOT, CHAT, renderWorkspace, snapshot, workspaceValue } from '../workspace/harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));

const view = {
  entries: [
    {
      id: 1,
      model: [
        { role: 'user', content: 'Ask Helper to check the numbers.', timestamp: 1000 },
        {
          role: 'assistant',
          content: [
            {
              type: 'toolCall',
              id: 'call-1',
              name: 'message_bot',
              arguments: { bot: 'Helper', message: 'Check the numbers.' },
            },
          ],
          timestamp: 1100,
        },
        {
          role: 'toolResult',
          toolCallId: 'call-1',
          content: [
            { type: 'text', text: JSON.stringify({ chatId: 'kid', reply: 'Numbers checked.' }) },
          ],
          timestamp: 1200,
        },
        { role: 'assistant', content: [{ type: 'text', text: 'Done.' }], timestamp: 1300 },
      ],
    },
  ],
  docs: {},
};
const stepsOf = (state: ReturnType<typeof snapshot>) => {
  const row = buildTranscript(state, CHAT.id, BOT.id, null).find((r) => r.kind === 'steps');
  if (row?.kind !== 'steps') throw new Error('Expected a steps row.');
  return row;
};

test('a teammate this person can’t see is "a teammate", with no link to the chat it answered in', () => {
  const state = snapshot({ view });
  const row = stepsOf(state);
  expect(row.steps[0]!.label).toBe('Asking a teammate');
  expect(row.steps[0]!.childChatId).toBeNull();
  const talk = botTalk(row, state, CHAT.id)!;
  expect(talk.exchanges).toEqual([
    expect.objectContaining({ bot: null, chatId: null, request: null, reply: null }),
  ]);
  expect(JSON.stringify(talk)).not.toMatch(/Helper|kid|numbers/i);
  const hidden = renderWorkspace(<BotTalkRow row={talk} />, workspaceValue(state));
  expect(hidden.container.textContent).toBe('2 messages with a teammate');
  expect(screen.queryByRole('button')).toBeNull();
  hidden.unmount();

  const visible = snapshot({
    view,
    bots: [BOT, { ...BOT, id: 'helper', name: 'Helper' }],
    chats: [CHAT, { ...CHAT, id: 'kid', botId: 'helper', parentId: CHAT.id }],
  });
  expect(stepsOf(visible).steps[0]!.childChatId).toBe('kid');
  expect(botTalk(stepsOf(visible), visible, CHAT.id)!.exchanges[0]).toMatchObject({
    bot: { id: 'helper', name: 'Helper' },
    chatId: 'kid',
    request: 'Check the numbers.',
    reply: 'Numbers checked.',
  });
});
