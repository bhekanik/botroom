import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { createAppRouter } from '@/app';
import { ToastProvider } from '@/components/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { refreshState } from '@/live';
import { BotRosterUpdate } from '../../../contracts/schemas/bot-roster.ts';
import { snapshot, stubFetch, v1Error } from '../workspace/harness';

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

type Place = { pinned: boolean; revision: number };
const ROSTER_PATH = '/api/v1/bots/calm/roster';

function workspace(context: string, calm: Place) {
  const bot = (id: string, name: string, place: Place, lastMessageAt: number) => ({
    id,
    name,
    provider: 'openai',
    model: 'gpt-5.5',
    created: '2026-11-01T00:00:00Z',
    roster: {
      ...place,
      pinOrder: place.pinned ? 1 : null,
      signal: null,
      waiting: null,
      lastMessageAt,
      lastMessageId: 'm',
    },
  });
  const news = bot('news', 'News', { pinned: false, revision: 0 }, 2);
  const quiet = bot('calm', 'Calm', calm, 1);
  return snapshot({
    bots: calm.pinned ? [quiet, news] : [news, quiet],
    chats: [],
    attention: { context, chats: [], received: [], unread: [], items: [] },
  });
}

type PinReply = Response | ReturnType<typeof saved>;

async function open(
  answer: (body: ReturnType<typeof BotRosterUpdate.parse>) => PinReply | Promise<PinReply>,
) {
  const context = `context-${crypto.randomUUID()}`;
  const calm: Place = { pinned: false, revision: 3 };
  const server = { calm };
  const stub = stubFetch((path, body) => {
    if (path.startsWith('/api/v1/workspace')) return workspace(context, server.calm);
    if (path === ROSTER_PATH) return answer(BotRosterUpdate.parse(body));
    return {};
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
  const sidebar = await screen.findByRole('complementary', { name: 'Bots' });
  const order = () =>
    within(sidebar)
      .getAllByRole('button', { name: /^More for / })
      .map((button) => button.getAttribute('aria-label')!.slice('More for '.length));
  const menu = () =>
    within(sidebar).getByRole<HTMLButtonElement>('button', { name: 'More for Calm' });
  const choose = async (name: string) => {
    fireEvent.click(menu());
    fireEvent.click(await screen.findByRole('menuitem', { name }));
  };
  const posts = () =>
    stub.calls
      .filter((call) => call.path === ROSTER_PATH)
      .map((call) => BotRosterUpdate.parse(call.body));
  await waitFor(() => expect(order()).toEqual(['News', 'Calm']));
  return { client, server, sidebar, order, menu, choose, posts };
}

const saved = (revision: number) => ({
  data: { botId: 'calm', pinned: true, pinOrder: 1, revision },
});

test('a pin shows before the server answers, survives an older read and stays after the save', async () => {
  let answer!: (value: PinReply) => void;
  const view = await open(() => new Promise((resolve) => (answer = resolve)));
  await view.choose('Pin to top');
  await waitFor(() => expect(view.order()).toEqual(['Calm', 'News']));
  expect(within(view.sidebar).getByRole('heading', { name: 'Pinned' })).toBeTruthy();
  expect(view.menu().disabled).toBe(false);
  await act(() => refreshState(view.client));
  expect(view.order()).toEqual(['Calm', 'News']);
  fireEvent.click(view.menu());
  expect(
    (await screen.findByRole('menuitem', { name: 'Unpin' })).getAttribute('aria-disabled'),
  ).toBe('true');
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
  await act(async () => answer(saved(4)));
  expect(view.order()).toEqual(['Calm', 'News']);
  expect(within(view.sidebar).queryByRole('alert')).toBeNull();
});

test('a stale revision rolls the pin back, and Try again reads the new revision before sending', async () => {
  let attempts = 0;
  const view = await open(() => {
    attempts += 1;
    if (attempts > 1) {
      view.server.calm = { pinned: true, revision: 8 };
      return saved(8);
    }
    view.server.calm = { pinned: false, revision: 7 };
    return v1Error('Your pins changed on another device.', 409, 'stale_cursor');
  });
  await view.choose('Pin to top');
  const alert = await within(view.sidebar).findByRole('alert');
  expect(alert.textContent).toContain('Couldn’t pin Calm. Your pins changed on another device.');
  expect(view.order()).toEqual(['News', 'Calm']);
  expect(within(view.sidebar).queryByRole('heading', { name: 'Pinned' })).toBeNull();
  fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(view.posts()).toHaveLength(2));
  const [first, second] = view.posts();
  expect(first).toMatchObject({ pinned: true, expectedRevision: 3 });
  expect(second).toMatchObject({ pinned: true, expectedRevision: 7 });
  expect(second!.operationId).not.toBe(first!.operationId);
  await waitFor(() => expect(view.order()).toEqual(['Calm', 'News']));
  expect(within(view.sidebar).queryByRole('alert')).toBeNull();
});

test('an unconfirmed save rolls back, and Try again repeats the same operation', async () => {
  let attempts = 0;
  const view = await open(() => {
    attempts += 1;
    if (attempts === 1) throw new TypeError('offline');
    view.server.calm = { pinned: true, revision: 4 };
    return saved(4);
  });
  await view.choose('Pin to top');
  const alert = await within(view.sidebar).findByRole('alert');
  expect(alert.textContent).toContain('Cannot connect to Botroom.');
  expect(view.order()).toEqual(['News', 'Calm']);
  fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(view.posts()).toHaveLength(2));
  expect(view.posts()[1]).toEqual(view.posts()[0]);
  await waitFor(() => expect(view.order()).toEqual(['Calm', 'News']));
  expect(within(view.sidebar).queryByRole('alert')).toBeNull();
});

test('a saved pin stays shown while the next read is still the old one', async () => {
  const view = await open(() => saved(4));
  await view.choose('Pin to top');
  await waitFor(() => expect(view.posts()).toHaveLength(1));
  await act(() => refreshState(view.client));
  expect(view.order()).toEqual(['Calm', 'News']);
});
