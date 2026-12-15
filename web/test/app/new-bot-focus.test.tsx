import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { createAppRouter } from '@/app';
import { ToastProvider } from '@/components/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { FirstRun } from '@/app/FirstRun';
import {
  BOT,
  renderInRouter,
  snapshot,
  stubFetch,
  v1Error,
  workspaceValue,
} from '../workspace/harness';

class FixtureEventSource {
  addEventListener() {}
  close() {}
}
beforeEach(() => {
  vi.stubGlobal('EventSource', FixtureEventSource);
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.pushState({}, '', '/');
});
if (!Element.prototype.scrollTo) Element.prototype.scrollTo = () => {};

function open(
  raw: ReturnType<typeof snapshot>,
  onRequest?: (path: string, body: unknown) => unknown,
) {
  stubFetch((path, body) => {
    const custom = onRequest?.(path, body);
    if (custom !== undefined) return custom;
    return path.startsWith('/api/v1/workspace') ? raw : {};
  });
  window.history.pushState({}, '', '/');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <ToastProvider>
          <RouterProvider router={createAppRouter(client)} />
        </ToastProvider>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

test('the first run preserves focus on load and moves to the purpose field on request', async () => {
  open(snapshot({ bots: [], chats: [] }));
  await screen.findByRole('textbox', { name: 'Bot name' });
  expect(document.activeElement).toBe(document.body);
  fireEvent.click(screen.getByRole('button', { name: 'Add what it’s for (optional)' }));
  expect(document.activeElement).toBe(
    screen.getByRole('textbox', { name: /What should it help with/ }),
  );
  fireEvent.click(screen.getByRole('button', { name: /Researcher/ }));
  expect((screen.getByRole('textbox', { name: 'Bot name' }) as HTMLInputElement).value).toBe(
    'Researcher',
  );
});

test('the first run shows inline model setup when no models are connected yet', async () => {
  open(snapshot({ bots: [], chats: [], models: [], preferred: null, starterBotSeeded: false }));
  await screen.findByRole('heading', { name: 'Connect a provider' });
  expect(screen.getByRole('navigation', { name: 'Setup progress' })).toBeTruthy();
  expect(screen.queryByRole('textbox', { name: 'Bot name' })).toBeNull();
  expect(screen.getByText('ChatGPT')).toBeTruthy();
  expect(screen.getByText('OpenRouter')).toBeTruthy();
});

test('a custom provider alone unlocks first-run bot creation when starter PA was already seeded', async () => {
  open(
    snapshot({
      bots: [],
      chats: [],
      starterBotSeeded: true,
      models: [
        {
          provider: 'custom:local',
          id: 'qwen3:8b',
          name: 'qwen3:8b',
          payPerUse: false,
          custom: true,
        },
      ],
      preferred: null,
    }),
  );
  await screen.findByRole('textbox', { name: 'Bot name' });
  expect(screen.getByRole('navigation', { name: 'Setup progress' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Connect a provider' })).toBeNull();
});

const PA = {
  ...BOT,
  name: 'PA',
  face: { v: 1, body: 'clover', color: 'sky', eyes: 'pill', eyeScale: 1 },
  faceCustom: true,
  owned: true,
  instructions: 'PA brief',
  formerNames: [],
};

test('first run auto-provisions default PA when starterBotSeeded is false and a model is ready', async () => {
  const createdPayloads: Record<string, unknown>[] = [];
  open(snapshot({ bots: [], chats: [], starterBotSeeded: false }), (path, body) => {
    if (path === '/api/v1/bots' && body && typeof body === 'object') {
      createdPayloads.push(body as Record<string, unknown>);
      return PA;
    }
    if (path === '/api/v1/desks') {
      return { data: { chatId: 'chat-pa-1', botId: PA.id } };
    }
    return undefined;
  });

  await waitFor(() => expect(createdPayloads.length).toBe(1));
  expect(createdPayloads[0]?.name).toBe('PA');
  expect(createdPayloads[0]?.templateId).toBe('pa');
  expect(createdPayloads[0]?.greet).toBe(true);
  expect(createdPayloads[0]?.firstRun).toBe(true);
});

test('every opening of the new bot dialog starts blank in the name field', async () => {
  open(snapshot());
  await screen.findByRole('complementary', { name: 'Bots' });
  const openDialog = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'New bot or group' }));
    const item = await screen.findByRole('menuitem', { name: 'New bot' });
    await act(async () => {
      fireEvent.click(item);
    });
    const field = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Name' });
    await waitFor(() => expect(document.activeElement).toBe(field));
    return field;
  };
  fireEvent.change(await openDialog(), { target: { value: 'Draft' } });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect((await openDialog()).value).toBe('');
});

test('new bot dialog shows library bots, infers clear names, and supports ignoring or vague names', async () => {
  open(snapshot());
  await screen.findByRole('complementary', { name: 'Bots' });
  fireEvent.click(screen.getByRole('button', { name: 'New bot or group' }));
  const item = await screen.findByRole('menuitem', { name: 'New bot' });
  await act(async () => {
    fireEvent.click(item);
  });

  const field = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Name' });
  expect(screen.getByText('Ready-made bots')).toBeTruthy();
  expect(screen.getByRole('button', { name: /ButlerBot/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: /FinanceBot/ })).toBeTruthy();

  fireEvent.change(field, { target: { value: 'Travel Planner' } });
  expect(screen.getByText(/Travel planning, flights, stays/i)).toBeTruthy();
  expect(screen.getByText(/If you connect Email \(Gmail\), I can/i)).toBeTruthy();
  expect(
    screen.getByRole('button', { name: /Compare direct and best-value flights across dates/ }),
  ).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Ignore' }));
  expect(screen.getByText(/Suggestions ignored/i)).toBeTruthy();

  fireEvent.change(field, { target: { value: 'Kestrel' } });
  expect(screen.getByText(/What should Kestrel focus on/i)).toBeTruthy();
});

test('new bot dialog surfaces library matches while typing and adopts live suggestions for novel names', async () => {
  open(snapshot(), (path, body) => {
    if (path === '/api/v1/bots/suggest') {
      const name = (body as { name?: string } | undefined)?.name;
      if (name === 'Sommelier') {
        return {
          data: {
            kind: 'domain',
            source: 'model',
            confidence: 'medium',
            templateId: null,
            roleSummary: 'Wine pairing and cellar management',
            tagline: 'Pairs wines with meals and tracks bottles',
            suggestedFace: null,
            focusOptions: [
              'Recommend pairings for menus and budgets',
              'Track bottles and drinking windows',
            ],
            defaultFocuses: [
              'Recommend pairings for menus and budgets',
              'Track bottles and drinking windows',
            ],
            instructions: 'I am Sommelier, your dedicated specialist for wine pairing.',
            recommendedConnections: [
              {
                id: 'google_sheets',
                tool: 'Google Sheets',
                benefit: 'track your cellar inventory automatically',
                how: 'logging bottles, vintages, and drinking windows',
              },
            ],
          },
        };
      }
    }
    return undefined;
  });
  await screen.findByRole('complementary', { name: 'Bots' });
  fireEvent.click(screen.getByRole('button', { name: 'New bot or group' }));
  const item = await screen.findByRole('menuitem', { name: 'New bot' });
  await act(async () => {
    fireEvent.click(item);
  });

  const field = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Name' });
  fireEvent.change(field, { target: { value: 'Sommelier' } });
  expect(await screen.findByText(/Wine pairing and cellar management/i)).toBeTruthy();
  expect(
    screen.getByRole('button', { name: /Recommend pairings for menus and budgets/ }),
  ).toBeTruthy();
});

test('PA setup still offers a retry after the workspace updates during creation', async () => {
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => (finish = resolve));
  const state = snapshot({ bots: [], chats: [], starterBotSeeded: false });
  let attempts = 0;
  stubFetch((path) => {
    if (path === '/api/v1/bots') {
      attempts++;
      return attempts === 1 ? pending : PA;
    }
    if (path === '/api/v1/desks') return { chatId: 'desk-pa', botId: BOT.id };
    return {};
  });
  const previous = workspaceValue(state);
  const current = workspaceValue({ ...state }, { narrow: true });
  const { update } = await renderInRouter(<FirstRun />, previous, '/');
  await waitFor(() => expect(attempts).toBe(1));
  update(current);
  finish(v1Error('Could not create your PA.'));
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(current.openChat).toHaveBeenCalledWith(BOT.id, 'desk-pa'));
  expect(attempts).toBe(2);
  expect(previous.openChat).not.toHaveBeenCalled();
});

test('PA setup waits for the refreshed roster and uses the latest navigation', async () => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => (release = resolve));
  const refresh = vi.fn(() => pending);
  const state = snapshot({ bots: [], chats: [], starterBotSeeded: false });
  const { calls } = stubFetch((path) => {
    if (path === '/api/v1/bots') return PA;
    if (path === '/api/v1/desks') return { chatId: 'desk-pa', botId: PA.id };
    return {};
  });
  const previous = workspaceValue(state, { refresh });
  const current = workspaceValue(state, { refresh, narrow: true });
  const { update } = await renderInRouter(<FirstRun />, previous, '/');
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  update(current);
  expect(previous.openChat).not.toHaveBeenCalled();
  expect(current.openChat).not.toHaveBeenCalled();
  release();
  await waitFor(() => expect(current.openChat).toHaveBeenCalledWith(PA.id, 'desk-pa'));
  expect(calls.filter((call) => call.path === '/api/v1/bots')).toHaveLength(1);
  expect(previous.openChat).not.toHaveBeenCalled();
});
