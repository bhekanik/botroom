import { fireEvent, screen, waitFor } from '@testing-library/react';
import { composerKey, drafts } from '@/data/drafts';
import { Composer } from '@/chat/Composer';
import {
  acceptedSend,
  BOT,
  isSend,
  renderWorkspace,
  snapshot,
  stubFetch,
  workspaceValue,
} from './harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => {
  vi.unstubAllGlobals();
  drafts.clear();
});

const field = () => {
  const element = screen.getByRole('textbox', { name: 'Message Researcher' });
  if (!(element instanceof HTMLTextAreaElement)) throw new Error('The composer is not a textarea.');
  return element;
};

test('sending with no conversation open opens the bot’s conversation and posts the message into it', async () => {
  const { posts } = stubFetch((path, body) => (isSend(path) ? acceptedSend(path, body) : {}));
  drafts.setContext('session-a');
  const openDesk = vi.fn(async (botId: string) => (botId === 'bot' ? 'fresh' : 'someone-else'));
  const value = workspaceValue(
    snapshot({ bots: [{ ...BOT, id: 'first', name: 'First' }, BOT], chats: [] }),
    { botId: 'bot', chatId: null, openDesk },
  );
  renderWorkspace(<Composer />, value);
  fireEvent.change(field(), { target: { value: 'First words' } });
  fireEvent.keyDown(field(), { key: 'Enter' });
  await waitFor(() => expect(value.refresh).toHaveBeenCalledTimes(1));
  expect(openDesk.mock.calls).toEqual([['bot']]);
  expect(posts().filter((call) => isSend(call.path))).toEqual([
    expect.objectContaining({
      path: '/api/v1/chats/fresh/messages',
      body: expect.objectContaining({ text: 'First words', operationId: expect.any(String) }),
    }),
  ]);
  expect(drafts.get(composerKey('bot'))).toBe('');
  expect(drafts.get(composerKey('fresh'))).toBe('');
  expect(field().value).toBe('');
});
