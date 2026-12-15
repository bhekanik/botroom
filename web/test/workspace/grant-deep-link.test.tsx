import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { createAppRouter } from '@/app/router';
import { loadConversation, preloadChatParts } from '@/chat';
import { ToastProvider } from '@/components/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { resetDecisions } from '@/decision-cards';
import { BOT, CHAT, snapshot, stubFetch } from './harness';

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
beforeAll(async () => {
  await loadConversation();
  await preloadChatParts();
});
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

const OFFER = {
  sink: 'net.read',
  scope: { hosts: ['news.example'], methods: ['GET', 'HEAD'] },
  dataClass: 'private',
  expiry: '30d',
  expiries: ['30d', '90d'],
};
const card = (
  id = 'target',
  payload: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
) => ({
  id,
  chatId: 'here',
  fingerprint: `fp-${id}`,
  revision: 2,
  status: 'pending',
  deadline: Date.now() + 60_000,
  created: Date.now(),
  payload: {
    kind: 'tool',
    tool: 'web_read',
    args: { url: 'https://news.example' },
    capabilityOffer: OFFER,
    ...payload,
  },
  ...extra,
});
const shell = () =>
  card('target', {
    kind: 'job',
    input: { kind: 'shell', command: 'curl https://news.example', workerId: 'mac' },
    computer: { id: 'mac', name: 'Mac' },
  });
const RAW = { ...snapshot(), workers: [{ id: 'mac', name: 'Mac' }] };
const LINK = '/b/bot/c/here?card=policy-target&grant=open';

async function openAt(
  path = LINK,
  initial: Record<string, unknown> = { ...RAW, policyCards: [card()] },
  serve?: (path: string) => unknown,
  decide?: () => unknown,
) {
  let raw = initial;
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const stub = stubFetch((request, body) => {
    if (request.startsWith('/api/v1/workspace')) return serve ? serve(request) : raw;
    if (request.endsWith('/decision')) return decide?.() ?? {};
    if (request === '/api/v1/desks') {
      const botId = typeof body === 'object' && body && 'botId' in body ? body.botId : null;
      const chat = snapshot(raw).chats.find((chat) => chat.botId === botId);
      return { chatId: chat?.id, botId };
    }
    return {};
  });
  window.history.pushState({}, '', path);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createAppRouter(client);
  await act(async () => {
    await router.load();
    render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <ToastProvider>
            <RouterProvider router={router} />
          </ToastProvider>
        </TooltipProvider>
      </QueryClientProvider>,
    );
  });
  return {
    ...stub,
    router,
    client,
    update: async (next: typeof initial) => {
      raw = next;
      await act(async () => {
        await client.invalidateQueries({ queryKey: ['state'] });
      });
    },
  };
}
const sheet = () => screen.findByRole('dialog', { name: 'Grant this crossing?' });
const decisions = (view: Awaited<ReturnType<typeof openAt>>) =>
  view.calls.filter(
    (call) => call.path.endsWith('/decision') || call.path.includes('/trust/capabilities'),
  );
const ready = () => screen.findByLabelText(/^Message /);

test.each([
  ['tool', () => card()],
  ['shell', shell],
] as const)(
  '%s grant links review the exact offer and send nothing before confirmation',
  async (_name, make) => {
    const target = make();
    const view = await openAt(LINK, { ...RAW, policyCards: [target] });
    const dialog = await sheet();
    expect(document.getElementById('policy-target')).toBeTruthy();
    expect(view.router.state.location.search).toMatchObject({
      card: 'policy-target',
      grant: 'open',
    });
    expect(dialog.querySelector('[data-grant-row="To"]')?.textContent).toBe(
      target.payload.capabilityOffer.scope.hosts[0],
    );
    expect(within(dialog).getByRole<HTMLInputElement>('radio', { name: 'This bot' }).checked).toBe(
      true,
    );
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    expect(decisions(view)).toEqual([]);
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Grant' }));
    });
    await waitFor(() => expect(decisions(view)).toHaveLength(1));
    expect(decisions(view)[0]).toMatchObject({
      path: '/api/v1/policy-cards/target/decision',
      body: {
        fingerprint: 'fp-target',
        decision: 'allow',
        grant: true,
        remember: false,
        expiry: '30d',
        scope: 'bot',
      },
    });
  },
);

test('a grant link to a queued ask never opens the older ask’s offer', async () => {
  const older = card(
    'older',
    { capabilityOffer: { ...OFFER, scope: { ...OFFER.scope, hosts: ['older.example'] } } },
    { created: 1 },
  );
  const view = await openAt(LINK, { ...RAW, policyCards: [older, card()] });
  const dialog = await sheet();
  expect(dialog.querySelector('[data-grant-row="To"]')?.textContent).toBe('news.example');
  expect(document.getElementById('policy-target')).toBeTruthy();
  expect(document.getElementById('policy-older')).toBeNull();
  expect(decisions(view)).toEqual([]);
});

test.each([
  ['other chat', LINK, card('target', {}, { chatId: 'elsewhere' }), {}],
  ['settled', LINK, card('target', {}, { status: 'denied' }), {}],
  [
    'no valid expiries',
    LINK,
    card('target', { capabilityOffer: { ...OFFER, expiries: [], expiry: undefined } }),
    {},
  ],
  ['foreign bot', LINK, card(), { bots: [{ ...BOT, access: { mine: false, owner: 'Other' } }] }],
  ['foreign computer', LINK, shell(), { workers: [] }],
  [
    'mismatched bot/chat',
    '/b/wrong/c/here?card=policy-target&grant=open',
    card(),
    {
      bots: [BOT, { ...BOT, id: 'wrong' }],
      chats: [CHAT, { ...CHAT, id: 'elsewhere', botId: 'wrong' }],
    },
  ],
] as const)(
  '%s cannot open a sheet or send a permission request',
  async (_name, path, target, extra) => {
    const view = await openAt(path, { ...RAW, policyCards: [target], ...extra });
    await ready();
    await view.update({ ...RAW, policyCards: [target], ...extra });
    expect(screen.queryByRole('dialog', { name: 'Grant this crossing?' })).toBeNull();
    expect(decisions(view)).toEqual([]);
  },
);

test.each(['changed offer', 'lost ownership'] as const)(
  '%s closes a displayed sheet without posting',
  async (reason) => {
    const view = await openAt();
    await sheet();
    const target =
      reason === 'changed offer'
        ? card('target', {
            capabilityOffer: { ...OFFER, scope: { ...OFFER.scope, hosts: ['changed.example'] } },
          })
        : card();
    const bots =
      reason === 'lost ownership'
        ? [{ ...BOT, access: { mine: false, owner: 'Other' } }]
        : RAW.bots;
    await view.update({ ...RAW, bots, policyCards: [target] });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(decisions(view)).toEqual([]);
  },
);
