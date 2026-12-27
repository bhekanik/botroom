import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { prefetchAllSettings, prefetchSettingsSection } from '@/settings/settings-prefetch';
import { ConnectionGroup } from '@/settings/ConnectionGroup';
import { AboutYouSection } from '@/settings/AboutYouSection';
import { renderInRouter, snapshot, stubFetch, workspaceValue } from '../workspace/harness';
import { useWarmPanel } from '@/app/use-warm-panel';
import { LiveContext } from '@/live/live-status';
import type { WorkspaceState } from '@/data';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function WarmPanelProbe({
  state,
  current,
  panelOpen,
}: {
  state: WorkspaceState;
  current: string;
  panelOpen: boolean;
}) {
  useWarmPanel(state, true, current, panelOpen);
  return null;
}

describe('settings prefetch and panel warming', () => {
  it('prefetches connection and about-you so sections render immediately with no loader', async () => {
    const { calls } = stubFetch((path) => {
      if (path.endsWith('/api/v1/settings/connection')) {
        return {
          effectiveMode: 'local',
          origin: 'http://127.0.0.1:4310',
          origins: ['http://127.0.0.1:4310'],
          workerOrigin: 'http://127.0.0.1:4310',
          context: 'ctx-1',
        };
      }
      if (path.endsWith('/api/v1/about-you')) {
        return {
          enabled: true,
          name: 'BK',
          categories: ['work'],
          sensitiveCategories: [],
          limits: { text: 300, quote: 300, entries: 100 },
          entries: [
            {
              id: 'ay-1',
              text: 'Builds Botroom',
              category: 'work',
              sensitive: false,
              pinned: false,
              origin: 'owner',
              botId: null,
              chatId: null,
              entryId: null,
              created: 1,
              confirmed: 1,
              revision: 1,
              removed: false,
              forgotten: false,
              quote: null,
              earlier: [],
            },
          ],
        };
      }
      return {};
    });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['access'], { user: { name: 'BK', email: 'bk@example.test' } });
    prefetchSettingsSection(client, 'account');
    prefetchSettingsSection(client, 'about');
    await vi.waitFor(() => {
      expect(client.getQueryData(['settings', 'connection'])).toBeDefined();
      expect(client.getQueryData(['about-you'])).toBeDefined();
    });

    const { unmount } = render(
      <QueryClientProvider client={client}>
        <ConnectionGroup />
      </QueryClientProvider>,
    );
    expect(screen.queryByText('Loading…')).toBeNull();
    expect(screen.getByText('Local')).toBeTruthy();
    unmount();

    await renderInRouter(
      <QueryClientProvider client={client}>
        <AboutYouSection />
      </QueryClientProvider>,
      workspaceValue(snapshot()),
    );
    expect(screen.queryByText('Loading…')).toBeNull();
    expect(screen.getByText('Builds Botroom')).toBeTruthy();
    expect(calls.length).toBeGreaterThan(0);
  });

  it('skips account-only settings queries when no account is signed in', async () => {
    const { calls } = stubFetch(() => ({}));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    prefetchSettingsSection(client, 'account');
    prefetchAllSettings(client);
    await vi.waitFor(() => {
      expect(calls.length).toBeGreaterThan(0);
    });
    expect(calls.some((call) => call.path.includes('/api/v1/account/sessions'))).toBe(false);
    expect(calls.some((call) => call.path.includes('/api/auth/passkey/'))).toBe(false);
    expect(calls.some((call) => call.path.includes('/api/v1/settings/connection'))).toBe(false);
  });

  it('useWarmPanel skips library and pages fan-out across other roster bots', async () => {
    vi.useFakeTimers();
    try {
      const { calls } = stubFetch((path) => {
        if (path.includes('/api/v1/usage')) {
          return {
            month: '2026-12',
            currentMonth: '2026-12',
            timezone: 'UTC',
            from: 0,
            to: 1,
            totals: { moneyMicros: 0, tokens: 0, computerSeconds: 0, events: 0, unreported: 0 },
            previous: { moneyMicros: 0, tokens: 0, computerSeconds: 0, events: 0, unreported: 0 },
            plans: [],
            daily: [],
            bots: [],
            jobs: [],
            runs: [],
            budgets: [],
            overall: { capMicros: null, spentMicros: 0, state: 'none' },
            fixedCosts: [],
            workspace: null,
            householdUse: [],
          };
        }
        if (path.includes('/library')) return { items: [], counts: { files: 0, links: 0 } };
        if (path.includes('/pages')) return { pages: [], expiryDays: 30 };
        if (path.includes('/skills')) return { skills: [], bundled: [], user: [] };
        return {};
      });

      const base = snapshot();
      const extraBots = Array.from({ length: 8 }, (_, index) => ({
        ...base.bots[0]!,
        id: `bot-other-${index}`,
        name: `OtherBot${index}`,
      }));
      const extraChats = extraBots.map((bot, index) => ({
        ...base.chats[0]!,
        id: `chat-other-${index}`,
        botId: bot.id,
        title: bot.name,
      }));
      const state: WorkspaceState = {
        ...base,
        bots: [...base.bots, ...extraBots],
        chats: [...base.chats, ...extraChats],
      };
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      client.setQueryData(['workspace', base.chats[0]!.id], state);

      render(
        <QueryClientProvider client={client}>
          <LiveContext.Provider
            value={{
              status: 'live',
              retryAt: null,
              retryNow: () => {},
              offline: false,
              catchingUp: false,
            }}
          >
            <WarmPanelProbe state={state} current={base.chats[0]!.id} panelOpen />
          </LiveContext.Provider>
        </QueryClientProvider>,
      );

      await vi.advanceTimersByTimeAsync(1000);
      expect(calls.some((call) => call.path.includes(base.bots[0]!.id))).toBe(true);
      expect(
        calls.some(
          (call) =>
            call.path.includes('bot-other-') &&
            (call.path.includes('/library') || call.path.includes('/pages')),
        ),
      ).toBe(false);
      expect(calls.some((call) => call.path.includes('bot-other-7'))).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

it('keeps preloaded people and phone settings separate between sessions', async () => {
  const client = new QueryClient();
  stubFetch((path) => (path.includes('/people') ? { people: [] } : { provider: 'agentphone' }));
  prefetchSettingsSection(client, 'people', 'first');
  prefetchSettingsSection(client, 'phone', 'first');
  await vi.waitFor(() => {
    expect(client.getQueryData(['people', 'first', ''])).toEqual({ people: [] });
    expect(client.getQueryData(['phone-settings', 'first'])).toEqual({ provider: 'agentphone' });
  });
  expect(client.getQueryData(['people', 'second', ''])).toBeUndefined();
  expect(client.getQueryData(['phone-settings', 'second'])).toBeUndefined();
});
