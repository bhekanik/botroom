import { QueryClient } from '@tanstack/react-query';
import { withAccount } from '@/live/chat-scope';
import { fetchState } from '@/live/state';
import { stateKey } from '@/data';
import { BOT, snapshot } from '../workspace/harness';

const envelope = (data: unknown) =>
  new Response(JSON.stringify({ data, meta: { requestId: 'r', contractVersion: 'v' } }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

const chatPart = (context: string) => ({
  view: { entries: [{ id: 'e1', type: 'message' }], docs: {} },
  jobs: [],
  attention: { context, received: [{ id: 7, messageKey: '["e1"]' }], unread: [] },
});

afterEach(() => vi.unstubAllGlobals());

test('warming another chat keeps the current snapshot until the account changes', () => {
  const chat = snapshot();
  const warmed = snapshot(chatPart('session-a'));
  expect(withAccount(chat, warmed)).toBe(chat);

  const renamed = snapshot({ bots: [{ ...BOT, name: 'Renamed' }] });
  const updated = withAccount(chat, renamed);
  expect(updated?.bots[0]?.name).toBe('Renamed');
  expect(updated?.view).toBe(chat.view);
  expect(updated?.attention).toBe(chat.attention);
  expect(withAccount(chat, snapshot(chatPart('session-b')))).toBeNull();
});

test('a warm read fetches only the chat scope and lays it over the cached account; another session reads it whole', async () => {
  const client = new QueryClient();
  const account = snapshot({
    bots: [{ ...BOT, name: 'Cached' }],
    stopNotice: { id: 's', text: 'old' },
  });
  client.setQueryData(stateKey(null), account);
  const urls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      urls.push(url);
      return url.includes('scope=chat')
        ? envelope(chatPart(url.includes('chat-2') ? 'session-a' : 'session-b'))
        : envelope({ ...chatPart('session-b'), bots: [{ ...BOT, name: 'Whole' }], chats: [] });
    }),
  );

  const warmed = await fetchState('chat-2', undefined, client, {
    streamLive: true,
    prefetch: true,
  });
  expect([
    urls,
    warmed.bots[0]?.name,
    warmed.attention?.received.length,
    warmed.stopNotice,
  ]).toEqual([['/api/v1/workspace?chat=chat-2&scope=chat'], 'Cached', 1, undefined]);

  urls.length = 0;
  window.__botroomEarlyRead = {
    path: '/api/v1/workspace?chat=chat-3',
    started: Date.now(),
    read: Promise.resolve({
      ...chatPart('session-a'),
      bots: [{ ...BOT, name: 'Early' }],
      chats: [],
    }),
  };
  const other = await fetchState('chat-3', undefined, client, { streamLive: true, prefetch: true });
  expect([urls, other.bots[0]?.name]).toEqual([
    ['/api/v1/workspace?chat=chat-3&scope=chat', '/api/v1/workspace?chat=chat-3'],
    'Whole',
  ]);

  urls.length = 0;
  client.setQueryData(
    stateKey(null),
    snapshot({
      bots: [{ ...BOT, name: 'Cached' }],
      chats: [
        { id: 'here', botId: BOT.id, groupId: null },
        { id: 'chat-2', botId: BOT.id, groupId: null },
      ],
    }),
  );
  const coldSwitch = await fetchState('chat-2', undefined, client, { streamLive: true });
  expect([urls, coldSwitch.bots[0]?.name]).toEqual([
    ['/api/v1/workspace?chat=chat-2&scope=chat'],
    'Cached',
  ]);

  urls.length = 0;
  const uncachedChat = await fetchState('chat-new', undefined, client, { streamLive: true });
  expect([urls, uncachedChat.bots[0]?.name]).toEqual([
    ['/api/v1/workspace?chat=chat-new'],
    'Whole',
  ]);
});
