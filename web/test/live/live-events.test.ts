import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { applyLiveEvent, expectReceiptEcho, type LiveEventType } from '@/live/live-events';
import { resetActivityPatches } from '@/live/activity-patches';
import { resetChatPatches } from '@/live/chat-patches';
import { resetProgressPatches, withProgressPatches } from '@/live/progress-patches';
import { workFeedback } from '@/transcript';
import { stateKey } from '@/live/state';
import { liveEvent } from './live-event';
import type { WorkspaceState } from '@/data/schema';
import { snapshot, BOT, CHAT } from '../workspace/harness';

const thinking = {
  state: 'thinking',
  chatId: 'here',
  label: 'Thinking…',
  since: '2026-11-04T10:00:00.000Z',
  needsYou: 0,
};

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const fetches: string[] = [];
  const observe = (chatId: string) =>
    new QueryObserver(client, {
      queryKey: stateKey(chatId),
      queryFn: async () => {
        fetches.push(chatId);
        return snapshot();
      },
    }).subscribe(() => {});
  client.setQueryData(stateKey('here'), snapshot());
  client.setQueryData(stateKey('other'), snapshot());
  const unsubscribe = observe('here');
  fetches.length = 0;
  return {
    client,
    fetches,
    unsubscribe,
    state: (chatId: string) => client.getQueryData<WorkspaceState>(stateKey(chatId))!,
  };
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const json = (value: Record<string, unknown>, type = 'x') => liveEvent(type, value);
const raw = (type: string, resources: string, data = '{}') =>
  `{"type":"${type}","epoch":"00000000-0000-4000-8000-000000000000","cursor":"1","resources":${resources},"data":${data}}`;

afterEach(() => {
  resetActivityPatches();
  resetChatPatches();
  resetProgressPatches();
});

test('a burst of events while a snapshot is in flight neither cancels it nor is lost', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const releases: ((state: WorkspaceState) => void)[] = [];
  let calls = 0;
  const observer = new QueryObserver(client, {
    queryKey: stateKey('here'),
    queryFn: ({ signal }) =>
      new Promise<WorkspaceState>((resolve, reject) => {
        calls++;
        signal.addEventListener('abort', () => reject(new Error('aborted')));
        releases.push(resolve);
      }),
  });
  const unsubscribe = observer.subscribe(() => {});
  await flush();
  expect(calls).toBe(1);
  for (let i = 0; i < 3; i++) applyLiveEvent(client, 'cards.changed', json({ chatId: 'here' }));
  await flush();
  expect(calls).toBe(1);
  const decided = { ...snapshot(), policyCards: [{ id: 'card', status: 'applied' }] };
  releases[0]!(snapshot());
  await flush();
  await flush();
  expect(calls).toBe(2);
  expect(client.getQueryData<WorkspaceState>(stateKey('here'))?.policyCards).toEqual([]);
  releases[1]!(decided as unknown as WorkspaceState);
  await flush();
  expect(calls).toBe(2);
  expect(observer.getCurrentResult().data?.policyCards).toEqual(decided.policyCards);
  unsubscribe();
});

test('agent-shaped or hostile payloads change nothing and never throw', async () => {
  const { client, fetches, state } = setup();
  const before = state('here');
  const hostile: [LiveEventType, unknown][] = [
    ['bot.activity', 'not json'],
    ['bot.activity', json({ botId: BOT.id, activity: { state: 'constructor', label: 1 } })],
    ['bot.activity', json({ botId: '__proto__', activity: thinking })],
    ['bot.activity', JSON.stringify([1, 2])],
    ['bot.activity', raw('bot.activity', '[1,2]')],
    [
      'bot.activity',
      raw('bot.activity', `{"botId":["${BOT.id}"]}`, `{"activity":${JSON.stringify(thinking)}}`),
    ],
    [
      'bot.activity',
      raw(
        'bot.activity',
        `{"botId":"${BOT.id}"}`,
        '{"activity":{"state":"working","label":{"toString":"x"}}}',
      ),
    ],
    ['progress', raw('progress', '{"chatId":{"toString":"here"}}', '{"tool":"x"}')],
    ['progress', raw('progress', '{"chatId":"here"}', '{"tool":{"name":"x"}}')],
    ['progress', raw('progress', '{"__proto__":{"chatId":"here","tool":"x"}}', '{"tool":"x"}')],
    ['progress', json({ chatId: '__proto__', tool: 'x' })],
    ['bot.activity', null],
    ['bot.activity', { botId: BOT.id, activity: thinking }],
  ];
  for (const [type, event] of hostile)
    expect(() => applyLiveEvent(client, type, event)).not.toThrow();
  await flush();
  expect(state('here')).toBe(before);
  expect(({} as Record<string, unknown>).tool).toBeUndefined();
  expect(fetches).toEqual([]);
  applyLiveEvent(client, 'progress', raw('progress', '{"chatId":"here"}', '{"tool":"web_read"}'));
  applyLiveEvent(
    client,
    'bot.activity',
    json({ botId: BOT.id, activity: thinking }, 'bot.activity'),
  );
  expect(state('here').progress).toEqual({ tool: 'web_read' });
  expect(state('here').bots[0]!.activity).toMatchObject({ state: 'thinking', label: 'Thinking…' });
  expect(state('other').progress).toBeNull();
});

test('a job change in another chat refreshes the open view, because it counts running jobs', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const fetches: (string | null)[] = [];
  const observe = (chatId: string | null) =>
    new QueryObserver(client, {
      queryKey: stateKey(chatId),
      queryFn: async () => {
        fetches.push(chatId);
        return snapshot();
      },
    }).subscribe(() => {});

  for (const open of [null, 'other', 'here']) {
    client.clear();
    client.setQueryData(stateKey(open), snapshot());
    const stop = observe(open);
    fetches.length = 0;
    applyLiveEvent(client, 'jobs.changed', json({ chatId: 'here' }));
    await flush();
    expect(fetches).toEqual([open]);
    fetches.length = 0;
    applyLiveEvent(client, 'cards.changed', json({ chatId: 'here' }));
    await flush();
    expect(fetches).toEqual(open === 'here' ? ['here'] : []);
    stop();
  }
});

test('progress patches respect event cursors across refetches and workFeedback reflects live server status', () => {
  const { client } = setup();
  applyLiveEvent(
    client,
    'progress',
    '{"type":"progress","epoch":"00000000-0000-4000-8000-000000000000","cursor":"5","resources":{"chatId":"here"},"data":{"tool":"web_read"}}',
  );
  const olderSnapshot = { ...snapshot(), activityCursor: '4', progress: null };
  expect(withProgressPatches(olderSnapshot, 'here').progress).toEqual({ tool: 'web_read' });
  const newerSnapshot = { ...snapshot(), activityCursor: '6', progress: null };
  expect(withProgressPatches(newerSnapshot, 'here').progress).toBeNull();

  const busyBase = snapshot();
  busyBase.chats = busyBase.chats.map((c) => (c.id === CHAT.id ? { ...c, busy: true } : c));
  busyBase.bots = busyBase.bots.map((b) =>
    b.id === BOT.id
      ? {
          ...b,
          activity: {
            state: 'working',
            chatId: CHAT.id,
            label: 'Reading failed-build.log',
            since: null,
            needsYou: 0,
          },
        }
      : b,
  );
  const workingFeedback = workFeedback({ state: busyBase, chatId: CHAT.id });
  expect(workingFeedback.label).toBe('Reading failed-build.log');
  expect(workingFeedback.active).toBe(true);

  busyBase.bots = busyBase.bots.map((b) =>
    b.id === BOT.id
      ? {
          ...b,
          activity: {
            state: 'writing',
            chatId: CHAT.id,
            label: 'Writing a reply…',
            since: null,
            needsYou: 0,
          },
        }
      : b,
  );
  expect(workFeedback({ state: busyBase, chatId: CHAT.id }).label).toBe('Writing a reply');

  busyBase.bots = busyBase.bots.map((b) =>
    b.id === BOT.id
      ? {
          ...b,
          activity: {
            state: 'thinking',
            chatId: CHAT.id,
            label: 'Comparing insurance quotes',
            since: null,
            needsYou: 0,
          },
        }
      : b,
  );
  expect(workFeedback({ state: busyBase, chatId: CHAT.id }).label).toBe(
    'Comparing insurance quotes',
  );

  busyBase.bots = busyBase.bots.map((b) =>
    b.id === BOT.id
      ? {
          ...b,
          activity: {
            state: 'thinking',
            chatId: CHAT.id,
            label: 'Thinking…',
            since: null,
            needsYou: 0,
          },
        }
      : b,
  );
  expect(workFeedback({ state: busyBase, chatId: CHAT.id }).label).toBe('Thinking');
});

test('the echo of this tab’s own receipt reads nothing; another tab’s receipt reads the account once', async () => {
  vi.useFakeTimers();
  try {
    const { client, fetches, unsubscribe } = setup();
    const echo = (read: number[]) =>
      applyLiveEvent(
        client,
        'attention.changed',
        raw('attention.changed', '{}', JSON.stringify({ read })),
      );
    expectReceiptEcho([7, 3]);
    echo([3, 7]);
    await vi.advanceTimersByTimeAsync(200);
    expect(fetches).toEqual([]);
    echo([3, 7]);
    await vi.advanceTimersByTimeAsync(200);
    expect(fetches).toEqual(['here']);
    unsubscribe();
  } finally {
    vi.useRealTimers();
  }
});

test('a chat status merges into every cached row without a read, keeps the cached preview, never overwrites a newer read, and an unlisted chat reads once', async () => {
  vi.useFakeTimers();
  try {
    const { client, fetches, unsubscribe, state } = setup();
    const cached = { ...CHAT, preview: 'Cached line' };
    client.setQueryData(stateKey('here'), snapshot({ chats: [cached], activityCursor: '10' }));
    client.setQueryData(stateKey('other'), snapshot({ chats: [cached], activityCursor: '30' }));
    const status = (id: string) => ({
      id,
      botId: 'bot',
      busy: true,
      lastRunId: 'run-2',
      lastRunStatus: 'running',
      runStarted: 5,
      runDeadline: 6,
      lastRunCost: null,
      lastRunUsage: null,
      pendingTeammateTask: false,
      lifecycle: { chatId: id, revision: 1, resolved: false, pinned: false, excluded: false },
      conversationModel: null,
      conversationThinking: null,
      requestedModel: null,
      groupId: null,
    });
    const updated = (cursor: number, chat: Record<string, unknown>) =>
      applyLiveEvent(
        client,
        'chat.updated',
        `{"type":"chat.updated","epoch":"00000000-0000-4000-8000-000000000000","cursor":"${cursor}","resources":{"chatId":"${String(chat.id)}","botId":"bot"},"data":${JSON.stringify({ chat })}}`,
      );
    updated(20, { ...status('here'), preview: 'Never from an event' });
    await vi.advanceTimersByTimeAsync(200);
    expect(fetches).toEqual([]);
    expect(state('here').chats[0]).toMatchObject({
      busy: true,
      lastRunStatus: 'running',
      lastRunId: 'run-2',
      preview: 'Cached line',
      title: 'Garden',
    });
    expect(state('other').chats[0]).toMatchObject({ busy: false, lastRunId: 'run-1' });
    updated(40, status('new'));
    await vi.advanceTimersByTimeAsync(200);
    expect(fetches).toEqual(['here']);
    unsubscribe();
  } finally {
    vi.useRealTimers();
  }
});
