import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { createAppRouter } from '@/app/router';
import { ToastProvider } from '@/components/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { resetDecisions } from '@/decision-cards';
import { STILL_WAITING } from '@/chat/needs-place';
import { snapshot, stubFetch } from './harness';
import { loadConversation } from '@/chat';

beforeAll(() => loadConversation());

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
class FixtureEventSource {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    queueMicrotask(() => this.onopen?.());
  }
  addEventListener() {}
  close() {}
}
beforeEach(() => {
  vi.stubGlobal('EventSource', FixtureEventSource);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetDecisions();
  window.history.pushState({}, '', '/');
});
if (!Element.prototype.scrollTo) Element.prototype.scrollTo = () => {};

const rule = (over: Record<string, unknown> = {}) => ({
  id: 'r1',
  text: 'Don’t read mine.',
  kind: 'do_not',
  status: 'pending',
  created: Date.parse('2026-11-14T03:00:00Z'),
  decided: null,
  message: null,
  ...over,
});
const waiting = {
  context: 'session-a',
  chats: [],
  received: [],
  unread: [],
  items: [{ chatId: 'here', kind: 'input', target: 'constraint-r1', at: 1 }],
};

async function open(path: string) {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  window.history.pushState({}, '', path);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createAppRouter(client);
  await act(async () => {
    await router.load();
  });
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return router;
}

test('a rule the overnight review proposed opens as a card; Keep sends the decision for this chat', async () => {
  let current = rule({ message: { chatId: 'here', entryId: 'j7' } });
  const { calls } = stubFetch((path) => {
    if (path.startsWith('/api/v1/constraint-proposals/')) {
      current = rule({ status: 'active', decided: Date.now(), message: current.message });
      return { data: { id: 'r1', status: 'active', kept: true } };
    }
    return path.startsWith('/api/v1/workspace')
      ? snapshot({ constraintProposals: [current], attention: waiting })
      : {};
  });
  await open('/b/bot/c/here?card=constraint-r1');
  expect(await screen.findByText('Keep this rule?', undefined, { timeout: 8000 })).toBeTruthy();
  expect(screen.getByText('“Don’t read mine.”')).toBeTruthy();
  expect(screen.getByText('Something not to do')).toBeTruthy();
  expect(screen.queryByText(STILL_WAITING)).toBeNull();
  expect(screen.getByRole('link', { name: 'this message' }).getAttribute('href')).toBe(
    '/b/bot/c/here?at=entry-j7',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Keep rule' }));
  await waitFor(() =>
    expect(calls.find((c) => c.path === '/api/v1/constraint-proposals/r1/decision')?.body).toEqual({
      chatId: 'here',
      keep: true,
    }),
  );
  expect(await screen.findByText('You kept a rule')).toBeTruthy();
}, 15_000);

test('a rule whose source message is gone says so plainly and still shows its saved quote', async () => {
  stubFetch((path) =>
    path.startsWith('/api/v1/workspace')
      ? snapshot({
          constraintProposals: [rule({ quote: "Please don't read my personal Gmail." })],
          attention: waiting,
        })
      : {},
  );
  await open('/b/bot/c/here?card=constraint-r1');
  expect(
    await screen.findByText(/a message that is no longer in this conversation/, undefined, {
      timeout: 8000,
    }),
  ).toBeTruthy();
  expect(screen.getByText("You said: “Please don't read my personal Gmail.”")).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'this message' })).toBeNull();
}, 15_000);

test('an item that is still open but cannot be shown here never says it was handled', async () => {
  stubFetch((path) =>
    path.startsWith('/api/v1/workspace') ? snapshot({ attention: waiting }) : {},
  );
  await open('/b/bot/c/here?card=constraint-r1');
  expect(await screen.findByText(STILL_WAITING, undefined, { timeout: 8000 })).toBeTruthy();
  expect(screen.queryByText('That item was already handled.')).toBeNull();
  expect(screen.getByRole('button', { name: 'Open requests' })).toBeTruthy();
}, 15_000);
