vi.hoisted(() => {
  Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true });
});
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { CommandPalette } from '@/palette/CommandPalette';
import { preloadPalette } from '@/palette/load-dialog';
import { SearchPage } from '@/search/SearchPage';
import { setPaletteOpen } from '@/palette/open';
import { renderInRouter, snapshot, workspaceValue } from '../workspace/harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}
afterEach(() => {
  vi.unstubAllGlobals();
  setPaletteOpen(false);
});
beforeAll(() => preloadPalette());

const result = (over: Record<string, unknown> = {}) => ({
  kind: 'message',
  botId: 'b3',
  botName: 'ButlerBot',
  chatId: 'c1',
  date: '2026-10-14T09:00:00.000Z',
  role: 'person',
  snippet:
    'Thanks for the update. The form for the Westbridge council tax registration is in Drive. Please submit it before the first.',
  citation: 'journal:e7',
  anchor: 'entry-e7',
  compactionId: null,
  ...over,
});
const answer = (results: unknown[]) =>
  new Response(JSON.stringify({ data: { query: 'Westbridge', results }, meta: {} }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

test('telemetry is best effort when it cannot be sent, and never carries the words searched for', async () => {
  const bodies: { session: string }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init: RequestInit) => {
      if (path.includes('/events')) {
        bodies.push(JSON.parse(String(init.body)));
        if (bodies.length > 1) return new Promise<Response>(() => {});
        throw new Error('offline');
      }
      return answer([result()]);
    }),
  );
  const { router } = await renderInRouter(<CommandPalette />, workspaceValue(snapshot()));
  act(() => setPaletteOpen(true));
  fireEvent.change(await screen.findByPlaceholderText(/Search everything/), {
    target: { value: 'Westbridge' },
  });
  fireEvent.click(await screen.findByRole('option', { name: /Westbridge council tax/ }));
  await waitFor(() => expect(router.state.location.pathname).toBe('/b/b3/c/c1'));
  expect(router.state.location.search).toEqual({ at: 'entry-e7' });
  expect(bodies).toEqual([
    { session: expect.stringMatching(/^[0-9a-f-]{36}$/), event: 'opened' },
    { session: bodies[0]!.session, event: 'result_opened', kind: 'message' },
  ]);
});

test('closing the palette forgets the words and the session; all results opens in the search field', async () => {
  const bodies: { session: string; event: string }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init: RequestInit) => {
      if (!path.includes('/events')) return answer([result()]);
      bodies.push(JSON.parse(String(init.body)));
      return new Response('{}', { status: 200 });
    }),
  );
  const { router } = await renderInRouter(
    <>
      <CommandPalette />
      <SearchPage />
    </>,
    workspaceValue(snapshot()),
  );
  const search = async () => {
    act(() => setPaletteOpen(true));
    const input = await screen.findByPlaceholderText<HTMLInputElement>(/Search everything/);
    expect(input.value).toBe('');
    await waitFor(() => expect(document.activeElement).toBe(input));
    fireEvent.change(input, { target: { value: 'Westbridge' } });
    await screen.findByRole('option', { name: /Westbridge council tax/ });
  };
  await search();
  act(() => setPaletteOpen(false));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await search();
  expect(bodies.map((body) => body.event)).toEqual(['opened', 'opened']);
  expect(bodies[1]!.session).not.toBe(bodies[0]!.session);
  fireEvent.click(screen.getByRole('option', { name: /See all results/ }));
  await waitFor(() => expect(router.state.location.pathname).toBe('/search'));
  expect(router.state.location.search).toEqual({ q: 'Westbridge' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(document.activeElement).toBe(screen.getByRole('searchbox'));
});
