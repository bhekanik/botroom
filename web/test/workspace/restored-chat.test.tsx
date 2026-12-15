import { QueryClient } from '@tanstack/react-query';
import { screen, waitFor } from '@testing-library/react';
import { Workspace } from '@/app/Workspace';
import { loadConversation } from '@/chat';
import { stateKey } from '@/data';
import { afterStateRestore, isRestored } from '@/live';
import { CHAT, renderInRouter, snapshot, stubFetch, workspaceValue } from './harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => vi.unstubAllGlobals());

test('the bot link opens its chat when the fetched workspace matches the saved copy', async () => {
  vi.stubGlobal('scrollTo', vi.fn());
  await loadConversation();
  const state = snapshot({ chats: [{ ...CHAT, kind: 'desk' }] });
  const client = new QueryClient();
  const key = stateKey(null);
  client.setQueryData(key, state);
  afterStateRestore(client);
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  stubFetch(async (path) => {
    if (!path.startsWith('/api/v1/workspace')) return {};
    await pending;
    return state;
  });
  const { router } = await renderInRouter(<Workspace />, workspaceValue(state), '/b/bot', client);
  await screen.findByText('Opening conversation…');
  expect(router.state.location.pathname).toBe('/b/bot');
  finish();
  await waitFor(() => expect(isRestored(null)).toBe(false));
  expect(client.getQueryData(key)).toBe(state);
  await waitFor(() => expect(router.state.location.pathname).toBe('/b/bot/c/here'));
});
