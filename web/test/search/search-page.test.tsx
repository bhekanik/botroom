import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { z } from '@/lib/zod-config';
import { SearchPage } from '@/search/SearchPage';
import { renderInRouter, snapshot, stubFetch, workspaceValue } from '../workspace/harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => vi.unstubAllGlobals());

const found = {
  data: {
    query: 'apple',
    results: [
      {
        kind: 'message',
        botId: 'b1',
        botName: 'Butler',
        chatId: 'c1',
        date: '2026-10-14T09:00:00.000Z',
        role: 'person',
        snippet: 'The apple order is ready.',
        citation: 'journal:e7',
        anchor: 'entry-e7',
        compactionId: null,
      },
    ],
  },
  meta: {},
};
const answer = (path: string) =>
  path.startsWith('/api/v1/search?') ? found : { data: {}, meta: {} };
const Event = z.strictObject({
  session: z.string(),
  event: z.string(),
  kind: z.string().optional(),
});
const pause = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 500)));
const field = () => screen.getByRole<HTMLInputElement>('searchbox');

test('the field and the address stay together while typing and across back and forward', async () => {
  stubFetch(answer);
  const { router } = await renderInRouter(
    <SearchPage />,
    workspaceValue(snapshot()),
    '/search?q=apple',
  );
  const address = () => new URLSearchParams(router.state.location.searchStr).get('q');
  const back = () => act(async () => router.history.back());
  const forward = () => act(async () => router.history.forward());
  const type = (value: string) => fireEvent.change(field(), { target: { value } });

  expect(field().value).toBe('apple');
  expect(document.activeElement).toBe(document.body);

  await act(async () => router.history.push('/search?q=banana'));
  await waitFor(() => expect(field().value).toBe('banana'));
  type('banana split ');
  await waitFor(() => expect(address()).toBe('banana split'));
  expect(field().value).toBe('banana split ');

  await back();
  await waitFor(() => expect(field().value).toBe('apple'));
  await pause();
  expect(address()).toBe('apple');
  await forward();
  await waitFor(() => expect(field().value).toBe('banana split'));

  type('abandoned');
  await back();
  await pause();
  expect([address(), field().value]).toEqual(['apple', 'apple']);

  fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
  await waitFor(() => expect(address()).toBeNull());
  await pause();
  expect(field().value).toBe('');
  expect(screen.getByText('What are you looking for?')).toBeTruthy();
});

test('a visit reports one opening and the opened result under one session, without the words', async () => {
  const { posts, calls } = stubFetch(answer);
  const { router } = await renderInRouter(<SearchPage />, workspaceValue(snapshot()), '/search');
  fireEvent.change(field(), { target: { value: 'apple' } });
  await screen.findByRole('link', { name: /apple order/ });
  fireEvent.change(field(), { target: { value: 'apple order' } });
  await waitFor(() => expect(calls.some((call) => call.path.includes('q=apple+order'))).toBe(true));
  fireEvent.click(await screen.findByRole('link', { name: /apple order/ }));
  await waitFor(() => expect(router.state.location.pathname).toBe('/b/b1/c/c1'));
  const events = posts()
    .filter((call) => call.path.endsWith('/search/events'))
    .map((call) => Event.parse(call.body));
  expect(events).toEqual([
    { session: expect.stringMatching(/^[0-9a-f-]{36}$/), event: 'opened' },
    { session: events[0]!.session, event: 'result_opened', kind: 'message' },
  ]);
});
