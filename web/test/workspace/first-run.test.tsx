import { afterEach, expect, test, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { FirstRun } from '@/app/FirstRun';
import { disconnectedOpenRouter } from '../settings/openrouter-fixtures';
import { disconnectedSubscription } from '../settings/subscription-fixtures';
import { renderInRouter, snapshot, stubFetch, workspaceValue } from './harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));

afterEach(() => {
  vi.unstubAllGlobals();
});

test('first run shows step 2 provider choices when no models are connected', async () => {
  stubFetch((path) => {
    if (path === '/api/access') return { user: { id: 'u1', name: 'BK', email: 'bk@example.com' } };
    if (path === '/api/v1/providers/subscription') return disconnectedSubscription;
    if (path === '/api/v1/providers/openrouter') return disconnectedOpenRouter;
    if (path === '/api/v1/providers/custom') return { providers: [], limit: 5, storage: true };
    return {};
  });
  const state = snapshot({ bots: [], chats: [], models: [], preferred: null });
  await renderInRouter(<FirstRun />, workspaceValue(state), '/');
  expect(await screen.findByRole('heading', { name: 'Connect a provider' })).toBeTruthy();
  expect(screen.getByRole('navigation', { name: 'Setup progress' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Sign in with ChatGPT' })).toBeTruthy();

  const openRouterBtn = screen.getByRole('button', { name: 'Add API key' });
  await waitFor(() => expect((openRouterBtn as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(openRouterBtn);
  expect(await screen.findByLabelText('OpenRouter API key')).toBeTruthy();
});

test('first run lets the owner pick a starter role, customize look, and create a bot', async () => {
  const createdBot = {
    id: 'bot-1',
    name: 'Researcher',
    face: { v: 1, body: 'blob', color: 'sky', eyes: 'pill', eyeScale: 1 },
    faceCustom: true,
    owned: true,
    provider: 'openai',
    model: 'gpt-5.5',
    created: '2026-12-10T00:00:00Z',
    instructions: 'Compare options carefully',
    formerNames: [],
  };
  const calls = stubFetch((path) => {
    if (path === '/api/access') return { user: { id: 'u1', name: 'BK', email: 'bk@example.com' } };
    if (path === '/api/v1/bots') return createdBot;
    if (path === '/api/v1/desks') return { botId: 'bot-1', chatId: 'chat-1' };
    return {};
  });
  const state = snapshot({
    bots: [],
    chats: [],
    models: [{ provider: 'openai', id: 'gpt-5.5', name: 'GPT-5.5' }],
    preferred: { provider: 'openai', id: 'gpt-5.5', name: 'GPT-5.5' },
  });
  const value = workspaceValue(state);
  await renderInRouter(<FirstRun />, value, '/');

  expect(await screen.findByRole('heading', { name: 'Who’s on your team?' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Customize look' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Shuffle bot face' })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: /Researcher/i }));
  expect((screen.getByLabelText('Bot name') as HTMLInputElement).value).toBe('Researcher');
  expect(screen.getByRole('button', { name: 'Meet Researcher' })).toBeTruthy();
  expect(
    (screen.getByLabelText(/What should it help with/i) as HTMLTextAreaElement).value,
  ).toContain('Primary-source verification');

  fireEvent.click(screen.getByRole('button', { name: 'Customize look' }));
  expect(screen.getByRole('button', { name: 'Done customizing' })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Meet Researcher' }));
  await waitFor(() => expect(value.openChat).toHaveBeenCalledWith('bot-1', 'chat-1'));
  const postBot = calls.calls.find((c) => c.path === '/api/v1/bots');
  expect(postBot?.body).toMatchObject({
    name: 'Researcher',
    provider: 'openai',
    model: 'gpt-5.5',
    face: expect.objectContaining({ v: 1 }),
  });
});
