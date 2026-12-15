import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { createAppRouter } from '@/app/router';
import { ToastProvider } from '@/components/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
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
  window.history.pushState({}, '', '/');
});
if (!Element.prototype.scrollTo) Element.prototype.scrollTo = () => {};

test('a link to a reconnect request opens Settings at App connections', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  stubFetch((path) => (path.startsWith('/api/v1/workspace') ? snapshot() : {}));
  window.history.pushState({}, '', '/b/bot/c/here?card=reconnect-r1');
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
  await waitFor(() =>
    expect(router.state.location.search).toEqual({ settings: 'app-connections' }),
  );
  expect(router.state.location.pathname).toBe('/b/bot/c/here');
  expect(await screen.findByRole('dialog', { name: 'Settings' }, { timeout: 8000 })).toBeTruthy();
});
