import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { applyLiveEvent } from '@/live/live-events';
import { catchUpHeldChats } from '@/live/held-chats';
import { resetActivityPatches } from '@/live/activity-patches';
import { stateKey, type WorkspaceState } from '@/data';
import { resetTranscriptClocks } from '@/transcript/transcript-window';
import { BOT, CHAT, snapshot } from '../workspace/harness';
import { liveEvent } from './live-event';

const entry = (id: number) => ({ id: `e${id}`, type: 'message' });
const windowOf = (from: number, to: number, total: number) => ({
  start: from,
  total,
  firstId: to > from ? `e${from}` : null,
  lastId: to > from ? `e${to - 1}` : null,
  hasEarlier: from > 0,
  hasLater: to < total,
});
const range = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, index) => entry(from + index));

let onServer: Record<string, number>;
let asked: string[];
let broken: boolean;

const reply = (data: unknown) =>
  new Response(JSON.stringify({ data, meta: { requestId: 'r', contractVersion: 'v' } }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

beforeEach(() => {
  vi.useFakeTimers();
  onServer = { away: 1, other: 1 };
  asked = [];
  broken = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) => {
      asked.push(path);
      if (broken) throw new TypeError('Failed to fetch');
      const url = new URL(path, 'http://botroom.test');
      const chatId = url.searchParams.get('chat') ?? url.pathname.split('/')[4]!;
      const total = onServer[chatId] ?? 0;
      if (url.pathname.endsWith('/transcript')) {
        const from = Number(url.searchParams.get('after')?.slice(1) ?? -1) + 1;
        return reply({
          entries: range(from, total),
          window: windowOf(from, total, total),
          receipts: [],
        });
      }
      return reply({
        view:
          url.searchParams.get('transcript') === 'none'
            ? null
            : { entries: range(0, total), window: windowOf(0, total, total), docs: {} },
        jobs: [],
        attention: { context: 'session-a', received: [], unread: [] },
      });
    }),
  );
});

afterEach(() => {
  resetActivityPatches();
  resetTranscriptClocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const held = () =>
  snapshot({
    chats: ['here', 'away', 'other'].map((id) => ({ ...CHAT, id })),
    view: { entries: range(0, 1), window: windowOf(0, 1, 1), docs: {} },
  });

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  for (const id of ['here', 'away', 'other']) client.setQueryData(stateKey(id), held());
  const stop = new QueryObserver(client, {
    queryKey: stateKey('here'),
    queryFn: async () => held(),
  }).subscribe(() => {});
  const messages = (id: string) =>
    client
      .getQueryData<WorkspaceState>(stateKey(id))
      ?.view?.entries.map((message) => String(message.id));
  const stale = (id: string) => client.getQueryState(stateKey(id))?.isInvalidated;
  return { client, messages, stale, stop };
}
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const appended = (client: QueryClient, chatId: string) =>
  applyLiveEvent(client, 'transcript.appended', liveEvent('transcript.appended', { chatId }));

test('a message for a chat that is not open is held before the chat opens, and the rest of the chat follows once', async () => {
  const { client, messages, stale, stop } = setup();
  onServer.away = 2;
  appended(client, 'away');
  await tick();
  expect(messages('away')).toEqual(['e0', 'e1']);
  expect(stale('away')).toBe(true);

  for (const total of [3, 4]) {
    onServer.away = total;
    appended(client, 'away');
    await tick(100);
  }
  expect(messages('away')).toEqual(['e0', 'e1', 'e2', 'e3']);
  expect(asked.filter((path) => path.startsWith('/api/v1/workspace'))).toEqual([]);

  await tick(2000);
  expect(asked.filter((path) => path.startsWith('/api/v1/workspace'))).toEqual([
    '/api/v1/workspace?chat=away&transcript=none&scope=chat',
  ]);
  expect(messages('away')).toEqual(['e0', 'e1', 'e2', 'e3']);
  expect(stale('away')).toBe(false);
  expect(messages('other')).toEqual(['e0']);
  stop();
});

test('another bot’s activity does not make an out-of-date chat count as current', async () => {
  const { client, stale, stop } = setup();
  await client.invalidateQueries({ queryKey: stateKey('away'), refetchType: 'none' });
  const activity = {
    state: 'thinking',
    chatId: 'here',
    label: 'Thinking…',
    since: '2026-11-04T10:00:00.000Z',
    needsYou: 0,
  };
  applyLiveEvent(client, 'bot.activity', liveEvent('bot.activity', { botId: BOT.id, activity }));
  expect(client.getQueryData<WorkspaceState>(stateKey('away'))?.bots[0]?.activity?.state).toBe(
    'thinking',
  );
  expect(stale('away')).toBe(true);
  expect(stale('here')).toBe(false);
  stop();
});

test('after a gap in the stream every held chat catches up, and a failed read leaves the chat readable and out of date', async () => {
  const { client, messages, stale, stop } = setup();
  onServer = { away: 3, other: 2 };
  broken = true;
  await client.invalidateQueries({ refetchType: 'none' });
  client.setQueryData(stateKey('here'), held());
  await catchUpHeldChats(client);
  expect(client.getQueryState(stateKey('away'))).toMatchObject({
    status: 'success',
    error: null,
    isInvalidated: true,
  });
  expect(messages('away')).toEqual(['e0']);

  broken = false;
  await catchUpHeldChats(client);
  await tick(100);
  expect([messages('away'), messages('other')]).toEqual([
    ['e0', 'e1', 'e2'],
    ['e0', 'e1'],
  ]);
  expect([stale('away'), stale('other')]).toEqual([false, false]);
  stop();
});
