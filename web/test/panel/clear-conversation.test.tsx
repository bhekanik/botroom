import { afterEach, expect, test, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { BotPinMenu } from '@/app/BotPinMenu';
import {
  BOT,
  renderInRouter,
  snapshot,
  stubFetch,
  v1Error,
  workspaceValue,
} from '../workspace/harness';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const roster = {
  pinned: false,
  pinOrder: null,
  revision: 0,
  lastMessageAt: 1,
  lastMessageId: 'message-1',
  signal: null,
};
const bot = (extra: Record<string, unknown> = {}) => ({ ...BOT, roster, ...extra });
const cleared = {
  botId: BOT.id,
  chatId: 'here',
  runs: 2,
  chats: 0,
  attachments: 0,
  replayed: false,
};
const CLEAR = '/api/v1/bots/bot/conversation/clear';

async function open(extra: Record<string, unknown> = {}) {
  const state = snapshot({ bots: [bot(extra)] });
  const view = await renderInRouter(
    <BotPinMenu bot={state.bots[0]!} onOpenChange={() => {}} />,
    workspaceValue(state),
  );
  fireEvent.click(screen.getByRole('button', { name: `More for ${BOT.name}` }));
  return view;
}
const choose = async () => {
  fireEvent.click(await screen.findByRole('menuitem', { name: /Clear conversation/ }));
  return screen.findByRole('alertdialog', { name: `Clear the conversation with “${BOT.name}”?` });
};

test('a refusal keeps the dialog open with the reason, and the retry carries the same operation ID', async () => {
  let attempts = 0;
  const { calls } = stubFetch((path) => {
    if (path !== CLEAR) return {};
    attempts += 1;
    return attempts === 1
      ? v1Error(
          'Its work is still stopping. Nothing was cleared. Try again in a moment.',
          503,
          'unavailable',
        )
      : cleared;
  });
  await open();
  await choose();
  fireEvent.click(screen.getByRole('button', { name: 'Clear conversation' }));
  expect((await screen.findByRole('alert')).textContent).toContain('Its work is still stopping');
  expect(screen.getByRole('alertdialog')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Clear conversation' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  const [first, second] = calls.filter((call) => call.path === CLEAR);
  expect(second!.body).toEqual(first!.body);
});
