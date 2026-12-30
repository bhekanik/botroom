import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { Composer } from '@/chat/Composer';
import { thinkingChangeWords } from '@/transcript';
import { CHAT, renderInRouter, snapshot, stubFetch, workspaceValue } from '../workspace/harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => vi.unstubAllGlobals());

async function openLevels(override: 'low' | 'medium' | 'high' | null) {
  const { posts } = stubFetch(() => ({
    data: {
      setting: 'chat_thinking:here',
      before: null,
      after: 'low',
      revision: 8,
      auditId: 8,
    },
  }));
  const refresh = vi.fn(async () => {});
  const state = snapshot({
    chats: [{ ...CHAT, conversationThinking: { override, revision: 7 } }],
  });
  await renderInRouter(<Composer />, workspaceValue(state, { refresh }));
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  fireEvent.click(
    await screen.findByRole('menuitem', {
      name: /Thinking level for this chat/,
    }),
  );
  await screen.findByRole('menuitemradio', { name: /Automatic/ });
  return {
    refresh,
    changes: () => posts().filter((c) => c.path.endsWith('/preferences/change')),
  };
}

test('the + menu shows Automatic until a level is chosen, and saves the choice for this chat', async () => {
  const { changes, refresh } = await openLevels(null);
  expect(
    screen.getByRole('menuitemradio', { name: /Automatic/ }).getAttribute('aria-checked'),
  ).toBe('true');
  fireEvent.click(screen.getByRole('menuitemradio', { name: /Low/ }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect(changes().map((call) => call.body)).toEqual([
    {
      botId: 'bot',
      chatId: 'here',
      setting: 'chat_thinking',
      expectedRevision: 7,
      value: 'low',
    },
  ]);
});

test('Automatic clears a chosen level', async () => {
  const { changes } = await openLevels('high');
  expect(screen.getByRole('menuitemradio', { name: /High/ }).getAttribute('aria-checked')).toBe(
    'true',
  );
  fireEvent.click(screen.getByRole('menuitemradio', { name: /Automatic/ }));
  await waitFor(() => expect(changes()).toHaveLength(1));
  expect(changes()[0]!.body).toMatchObject({
    value: null,
    expectedRevision: 7,
  });
});

test('the history line uses the same words as the menu', () => {
  const words = (beforeValue: string, afterValue: string) =>
    thinkingChangeWords({ setting: 'chat_thinking:here', beforeValue, afterValue });
  expect(words('null', '"high"')).toBe('Thinking level: Automatic → High');
  expect(words('"low"', 'null')).toBe('Thinking level: Low → Automatic');
  expect(
    thinkingChangeWords({ setting: 'chat_model:here', beforeValue: 'null', afterValue: 'null' }),
  ).toBe(null);
});
