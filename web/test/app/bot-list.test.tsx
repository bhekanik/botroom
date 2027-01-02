import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { createAppRouter } from '@/app/router';
import { setSidebarCollapsed } from '@/workspace-context';
import { ToastProvider } from '@/components/toast';
import { Sidebar } from '@/app/Sidebar';
import { BotPinMenu } from '@/app/BotPinMenu';
import { LiveContext } from '@/live/live-status';
import { BOT, renderInRouter, snapshot, stubFetch, workspaceValue } from '../workspace/harness';

vi.mock('@/faces/BotFace', () => ({
  BotFace: ({ label }: { label?: string }) => (label ? <span>{label}</span> : null),
}));
class FixtureEventSource {
  onopen: (() => void) | null = null;
  constructor() {
    queueMicrotask(() => this.onopen?.());
  }
  addEventListener() {}
  close() {}
}
beforeEach(() => {
  vi.stubGlobal('EventSource', FixtureEventSource);
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.pushState({}, '', '/');
});
if (!Element.prototype.scrollTo) Element.prototype.scrollTo = () => {};

const BASE = {
  provider: 'openai',
  model: 'gpt-5.5',
  created: '2026-11-01T00:00:00Z',
};
const place = (more: Record<string, unknown> = {}) => ({
  pinned: false,
  pinOrder: null,
  revision: 0,
  signal: null,
  waiting: null,
  lastMessageAt: 1,
  lastMessageId: 'm',
  ...more,
});
const waits = (label: string, chatId: string, card: string | null, count = 1) => ({
  label,
  chatId,
  card,
  count,
});
const chat = (id: string, botId: string, more: Record<string, unknown> = {}) => ({
  id,
  botId,
  title: id,
  kind: 'desk',
  preview: `Last words of ${id}`,
  created: '2026-11-01T00:00:00Z',
  ...more,
});
const GROUP = {
  id: 'home',
  name: 'Weekend',
  bots: ['chef'],
  people: [],
  preview: 'You: hello',
  roster: { signal: null, waiting: null },
};
const base = (more: Record<string, unknown> = {}) => ({
  ...snapshot({
    bots: [
      {
        ...BASE,
        id: 'pa',
        name: 'PA',
        roster: place({
          signal: 'approval',
          waiting: waits('Needs your approval · 2 waiting', 'pa-desk', 'intent-old', 2),
        }),
      },
      {
        ...BASE,
        id: 'chef',
        name: 'Chef',
        roster: place({
          signal: 'failure',
          waiting: waits('Couldn’t finish', 'chef-handoff', 'received-9'),
        }),
      },
      { ...BASE, id: 'news', name: 'News', roster: place({ signal: 'reply' }) },
      { ...BASE, id: 'calm', name: 'Calm', roster: place() },
    ],
    chats: [
      chat('pa-desk', 'pa'),
      chat('chef-desk', 'chef'),
      chat('chef-handoff', 'chef', { kind: null, parentId: 'pa-desk' }),
      chat('chef-group', 'chef', { kind: 'group', groupId: 'home' }),
      chat('news-desk', 'news'),
      chat('calm-desk', 'calm'),
    ],
    groups: [
      {
        ...GROUP,
        roster: {
          signal: 'input',
          waiting: waits('Chef asks you', 'chef-group', 'chef-group:4:0'),
        },
      },
    ],
    ...more,
    attention: {
      context: `context-${crypto.randomUUID()}`,
      count: 4,
      chats: [],
      received: [],
      unread: [],
      items: [],
      ...(more.attention as Record<string, unknown>),
    },
  }),
});

async function openAt(path: string, raw: Record<string, unknown>, fail = false) {
  const stub = stubFetch((request) => {
    if (request.startsWith('/api/v1/workspace')) return raw;
    if (request.endsWith('/read-through'))
      return fail
        ? new Response(JSON.stringify({ error: { code: 'x', message: 'No', outcome: 'x' } }), {
            status: 500,
          })
        : { saved: true, marked: 1 };
    if (request.includes('/transcript'))
      return {
        group: { id: 'home', name: 'Weekend', revision: 1 },
        items: [],
        status: [],
        queued: [],
        retry: [],
        readThrough: 4,
      };
    return { saved: true };
  });
  window.history.pushState({}, '', path);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createAppRouter(client);
  const went: string[] = [];
  router.subscribe('onBeforeNavigate', ({ toLocation }) => went.push(toLocation.href));
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>,
  );
  await screen.findByRole('complementary', { name: 'Bots' });
  went.length = 0;
  return { stub, went };
}
const row = (name: RegExp) =>
  within(screen.getByRole('complementary', { name: 'Bots' })).getByRole('button', { name });

test('bot previews open their conversations even when a request waits in a different thread', async () => {
  const { went } = await openAt('/', base());
  const opens = async (name: RegExp) => {
    went.length = 0;
    await act(async () => {
      fireEvent.click(row(name));
    });
    return went[0];
  };
  expect(await opens(/^PA/)).toBe('/b/pa/c/pa-desk');
  expect(await opens(/^Chef/)).toBe('/b/chef/c/chef-desk');
  expect(await opens(/^News ?New reply/)).toBe('/b/news/c/news-desk');
  expect(await opens(/Weekend/)).toBe('/g/home?card=chef-group%3A4%3A0');
});

test('the bot menu still opens a waiting request in its own thread', async () => {
  const { went } = await openAt('/', base());
  fireEvent.click(row(/^More for Chef$/));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Couldn’t finish' }));
  await waitFor(() => expect(went[0]).toBe('/b/chef/c/chef-handoff?card=received-9'));
});

test('pins keep separate conversations, waiting words, menus and keyboard order', async () => {
  const raw = base();
  for (const bot of raw.bots.slice(0, 3)) bot.roster!.pinned = true;
  const { went } = await openAt('/', raw);
  const sidebar = within(screen.getByRole('complementary', { name: 'Bots' }));
  expect(sidebar.getByRole('heading', { name: 'Pinned' })).toBeTruthy();
  expect(sidebar.getByRole('heading', { name: 'Recent' })).toBeTruthy();
  const pa = row(/^PA.*Pinned.*Needs your approval/);
  const chef = row(/^Chef.*Pinned.*Couldn’t finish/);
  expect(
    row(/^News ?New reply.*Pinned.*Last words of news-desk/).querySelector('time'),
  ).toBeTruthy();
  fireEvent.keyDown(pa, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(chef);
  fireEvent.click(row(/^More for Chef$/));
  expect(await sidebar.findByRole('menuitem', { name: 'Unpin' })).toBeTruthy();
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
  expect(went).toEqual([]);
  await act(async () => {
    fireEvent.click(pa);
  });
  expect(went[0]).toBe('/b/pa/c/pa-desk');
  went.length = 0;
  await act(async () => {
    fireEvent.click(chef);
  });
  expect(went[0]).toBe('/b/chef/c/chef-desk');
});

test.each([
  { mine: false, pins: true, hint: 'Reconnect to save pins.' },
  { mine: true, pins: true, hint: 'Reconnect to save pins or clear a conversation.' },
  { mine: true, pins: false, hint: 'Reconnect to clear a conversation.' },
])(
  'offline advice matches the bot menu for mine=$mine and pins=$pins',
  async ({ mine, pins, hint }) => {
    const state = snapshot({
      bots: [
        {
          ...BOT,
          access: { mine, owner: mine ? null : 'Other' },
          roster: pins ? place() : undefined,
        },
      ],
    });
    await renderInRouter(
      <LiveContext.Provider
        value={{
          status: 'down',
          offline: true,
          catchingUp: false,
          retryAt: null,
          retryNow: vi.fn(),
        }}
      >
        <BotPinMenu bot={state.bots[0]!} onOpenChange={vi.fn()} />
      </LiveContext.Provider>,
      workspaceValue(state),
    );
    fireEvent.click(screen.getByRole('button', { name: 'More for Researcher' }));
    const menu = within(await screen.findByRole('menu'));
    expect(menu.getByText(hint)).toBeTruthy();
    expect(!!menu.queryByRole('menuitem', { name: 'Pin to top' })).toBe(pins);
    expect(!!menu.queryByRole('menuitem', { name: /Clear conversation/ })).toBe(mine);
  },
);

test('a row does not move a person who is already reading there', async () => {
  const { went } = await openAt('/b/pa/c/pa-desk', base());
  await act(async () => {
    fireEvent.click(row(/^PA/));
  });
  expect(went).toEqual([]);
  expect(window.location.pathname + window.location.search).toBe('/b/pa/c/pa-desk');
});

test('a row says its waiting words once in its accessible name, beside its dot, and a calm row shows the last words', async () => {
  await openAt('/', base());
  const name = (pattern: RegExp) => {
    const button = row(pattern);
    const hidden = button.querySelectorAll('[aria-hidden="true"]').length;
    return { text: button.textContent!.replace(/\s+/g, ' '), hidden, button };
  };
  const pa = name(/^PA/);
  expect(pa.button.querySelector('.roster-preview')?.textContent).toBe('Last words of pa-desk');
  expect(row(/^Chef/).querySelector('.roster-preview')?.textContent).toBe(
    'Last words of chef-desk',
  );
  expect(pa.text.match(/Needs your approval/g)).toHaveLength(1);
  expect(pa.text).toContain('Needs your approval · 2 waiting');
  expect(pa.button.querySelector('[data-kind="approval"]')).toBeTruthy();
  const group = name(/Weekend/);
  expect(group.text.match(/Chef asks you/g)).toHaveLength(1);
  expect(group.button.querySelector('[data-kind="input"]')).toBeTruthy();
  expect(name(/Couldn’t finish/).button.querySelector('[data-kind="failure"]')).toBeTruthy();
  expect(row(/^Calm/).textContent).toContain('Last words of calm-desk');
  expect(row(/^Calm/).querySelector('[data-kind]')).toBeNull();
});

test('a tidied group that waits stays in the list', async () => {
  const tidied = { ...GROUP, archived: true, archivedAt: 1 };
  await openAt(
    '/',
    base({
      groups: [
        {
          ...tidied,
          id: 'waits',
          name: 'Waits',
          roster: {
            signal: 'failure',
            waiting: waits('Chef couldn’t finish', 'chef-group', null),
          },
        },
        { ...tidied, id: 'quiet', name: 'Quiet' },
      ],
    }),
  );
  expect(row(/Waits/).textContent).toContain('Chef couldn’t finish');
  expect(screen.queryByText('Quiet')).toBeNull();
  expect(row(/Tidied groups \(1\)/)).toBeTruthy();
});

function expectValidLists() {
  const sidebar = screen.getByRole('complementary', { name: 'Bots' });
  for (const list of sidebar.querySelectorAll('ul'))
    expect([...list.children].map((child) => child.tagName)).toEqual(
      Array.from(list.children, () => 'LI'),
    );
  for (const item of sidebar.querySelectorAll('li')) expect(item.parentElement?.tagName).toBe('UL');
  expect(sidebar.querySelector('div[role="list"], [role="listitem"]')).toBeNull();
  const apps = within(sidebar).getByRole('button', { name: 'Connect apps' });
  const logs = within(sidebar).getByRole('link', { name: 'Activity & logs' });
  const group = row(/Weekend/);
  fireEvent.keyDown(row(/^Home$/), { key: 'ArrowDown' });
  expect(document.activeElement).toBe(row(/^PA/));
  expect(group.compareDocumentPosition(apps) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  for (const place of [apps, logs]) expect(place.closest('[data-sidebar-list]')).toBeNull();
  expect(apps.compareDocumentPosition(logs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
}

test('the sidebar and its rail keep every list item in a list, and rail rows still navigate', async () => {
  const raw = base();
  raw.bots[0]!.roster!.pinned = true;
  const { went } = await openAt('/', raw);
  const sidebar = () => screen.getByRole('complementary', { name: 'Bots' });
  expectValidLists();
  expect(
    within(sidebar()).getByRole('heading', { name: 'Pinned' }).nextElementSibling
      ?.firstElementChild,
  ).toBe(row(/^PA/).closest('li'));
  expect(row(/Weekend/).closest('ul[aria-label="Groups"]')).toBeTruthy();

  const button = row(/^PA/);
  await act(async () => button.focus());
  await act(async () => setSidebarCollapsed(true));
  await waitFor(() => expect(sidebar().dataset.rail).toBe('true'));
  expect(row(/^PA/)).toBe(button);
  expect(document.activeElement).toBe(button);
  expectValidLists();
  expect(row(/Weekend/).closest('ul[aria-label="Groups"]')).toBeTruthy();
  await act(async () => {
    fireEvent.click(row(/^PA/));
  });
  expect(went[0]).toBe('/b/pa/c/pa-desk?card=intent-old');
  await act(async () => setSidebarCollapsed(false));
});

const unread = {
  items: [
    { chatId: 'news-desk', kind: 'result', target: 'received-7', eventId: 7, at: 1 },
    { chatId: 'pa-desk', kind: 'result', target: 'received-12', eventId: 12, at: 2 },
  ],
};

async function markAll() {
  fireEvent.click(screen.getByRole('button', { name: 'Bot list menu' }));
  const item = await screen.findByRole('menuitem', { name: 'Mark all as read' });
  await act(async () => {
    fireEvent.click(item);
  });
}

test('Mark all as read is in the bot list’s menu and reads through the newest reply once', async () => {
  const { stub } = await openAt('/', base({ attention: unread }));
  await markAll();
  expect(await screen.findByText('Marked as read')).toBeTruthy();
  const sent = stub.calls.filter((call) => call.path.endsWith('/read-through'));
  expect(sent.map((call) => (call.body as { through: number }).through)).toEqual([12]);
});

test('Mark all as read marks each unread group only through what the list showed', async () => {
  const { stub } = await openAt(
    '/',
    base({ groups: [{ ...GROUP, unread: 2, lastMessageId: 9, botReplyAt: 1_234 }] }),
  );
  await markAll();
  expect(await screen.findByText('Marked as read')).toBeTruthy();
  const sent = stub.calls.filter((call) => call.path.endsWith('/read-through'));
  expect(sent.map((call) => (call.body as { groups: unknown }).groups)).toEqual([
    [{ groupId: 'home', through: 9, replyAt: 1_234 }],
  ]);
});

test('a failed Mark all as read says so and offers it again', async () => {
  const { stub } = await openAt('/', base({ attention: unread }), true);
  await markAll();
  expect(await screen.findByText('Couldn’t mark them as read.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() =>
    expect(stub.calls.filter((call) => call.path.endsWith('/read-through'))).toHaveLength(2),
  );
});

test('with nothing unread Mark all as read is disabled', async () => {
  await openAt('/', base());
  fireEvent.click(screen.getByRole('button', { name: 'Bot list menu' }));
  const item = await screen.findByRole('menuitem', { name: 'Mark all as read' });
  expect(item.getAttribute('aria-disabled')).toBe('true');
});

test('an old /needs-you address opens the bot list', async () => {
  await openAt('/needs-you', base());
  await waitFor(() => expect(window.location.pathname).toBe('/'));
  expect(row(/^PA/)).toBeTruthy();
});

test('a group in front of the person is read again when a bot fails after the last read', async () => {
  const listeners = new Map<string, (event: MessageEvent) => void>();
  vi.stubGlobal(
    'EventSource',
    class {
      onopen: (() => void) | null = null;
      constructor() {
        queueMicrotask(() => this.onopen?.());
      }
      addEventListener(type: string, listener: (event: MessageEvent) => void) {
        listeners.set(type, listener);
      }
      close() {}
    },
  );
  let failed = false;
  let reads = 0;
  const raw = base();
  Object.defineProperty(raw, 'groups', {
    enumerable: true,
    get: () => [
      {
        ...GROUP,
        unread: reads === 0 ? 1 : 0,
        roster: failed
          ? { signal: 'failure', waiting: waits('Basil couldn’t finish', 'chef-group', null) }
          : { signal: reads === 0 ? 'reply' : null, waiting: null },
      },
    ],
  });
  const { stub } = await openAt('/g/home', raw);
  const sent = () => stub.calls.filter((call) => call.path === '/api/v1/groups/home/read');
  await waitFor(() => expect(sent()).toHaveLength(1));
  reads = 1;
  await act(async () => {
    listeners.get('transcript.appended')?.(new MessageEvent('transcript.appended', { data: '{}' }));
  });
  failed = true;
  await act(async () => {
    listeners.get('transcript.appended')?.(new MessageEvent('transcript.appended', { data: '{}' }));
  });
  await waitFor(() => expect(sent()).toHaveLength(2));
});

test('phone Home puts the four actions in reach after the conversations', async () => {
  stubFetch((path) => (path === '/api/access' ? { user: { name: 'Sam Rivera' } } : {}));
  await renderInRouter(
    <Sidebar main />,
    workspaceValue(snapshot(), { narrow: true, home: true }),
    '/',
  );
  const home = within(screen.getByRole('main', { name: 'Bots' }));
  const account = await home.findByRole('button', { name: /Account and more: Sam Rivera/ });
  const actions = [
    home.getByRole('button', { name: /^Researcher/ }),
    home.getByRole('link', { name: 'Activity & logs' }),
    account,
    home.getByRole('button', { name: 'New bot or group' }),
    home.getByRole('button', { name: 'Bot list menu' }),
    home.getByRole('button', { name: 'Search bots and actions' }),
  ];
  for (const [index, action] of actions.slice(1).entries()) {
    expect(
      actions[index]!.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  }
});
