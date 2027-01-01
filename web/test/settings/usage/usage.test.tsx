import { afterEach, expect, test, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { UsageSection } from '@/settings/usage/UsageSection';
import type { Usage } from '@/data/usage-data';
import {
  renderInRouter,
  snapshot,
  stubFetch as stubRaw,
  workspaceValue,
  v1Only,
} from '../../workspace/harness';

const stubFetch = (respond: Parameters<typeof v1Only>[0] = () => ({})) => stubRaw(v1Only(respond));

afterEach(() => {
  vi.unstubAllGlobals();
});

function quantities(
  row: {
    money?: Partial<Usage['daily'][number]['money']>;
    tokens?: Partial<Usage['daily'][number]['tokens']>;
    seconds?: Partial<Usage['daily'][number]['seconds']>;
  } = {},
) {
  return {
    money: { openrouter: 0, speech: 0, web_search: 0, cloud_computer: 0, manual: 0, ...row.money },
    tokens: {
      subscription_model: 0,
      openrouter: 0,
      native_agent: 0,
      local_model: 0,
      custom_model: 0,
      ...row.tokens,
    },
    seconds: { cloud_computer: 0, worker_computer: 0, ...row.seconds },
  };
}
const days = (
  month: string,
  count: number,
  fill: (day: number) => {
    money?: Partial<Usage['daily'][number]['money']>;
    tokens?: Partial<Usage['daily'][number]['tokens']>;
    seconds?: Partial<Usage['daily'][number]['seconds']>;
  } = () => ({}),
) =>
  Array.from({ length: count }, (_, i) => ({
    day: `${month}-${String(i + 1).padStart(2, '0')}`,
    ...quantities(fill(i + 1)),
  }));

function usage(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    from: Date.UTC(2026, 10, 1),
    to: Date.UTC(2026, 11, 1),
    householdUse: [],
    overall: { capMicros: null, spentMicros: 14_520_000, state: 'ok' },
    month: '2026-11',
    currentMonth: '2026-11',
    timezone: 'Europe/London',
    today: '2026-11-04',
    previousMonth: '2026-10',
    comparedTo: 'same_time_last_month',
    owner: true,
    totals: { moneyMicros: 14_520_000, tokens: 1_250_000, computerSeconds: 3720, events: 12 },
    previous: { moneyMicros: 12_100_000, tokens: 0, computerSeconds: 0, events: 3 },
    plans: [
      { id: 'chatgpt', label: 'ChatGPT', tokens: 1_200_000, previousTokens: 0, unreported: 0 },
      { id: 'codex', label: 'Codex', tokens: 50_000, previousTokens: 0, unreported: 0 },
      { id: 'claude', label: 'Claude Code', tokens: 0, previousTokens: 0, unreported: 2 },
    ],
    daily: days('2026-11', 30, (d) =>
      d === 2
        ? {
            money: { openrouter: 9_000_000 },
            tokens: { subscription_model: 800_000, openrouter: 2400 },
          }
        : d === 4
          ? {
              money: { cloud_computer: 5_520_000 },
              seconds: { cloud_computer: 120, worker_computer: 3600 },
              tokens: { native_agent: 50_000 },
            }
          : {},
    ),
    bots: [
      {
        botId: 'bot',
        amountMicros: 14_520_000,
        tokens: 1_250_000,
        seconds: 3720,
        events: 9,
        model: 'gpt-5.5',
      },
      { botId: 'gone', amountMicros: 0, tokens: 400, seconds: 0, events: 1, model: null },
    ],
    jobs: [
      {
        job: 'conversation',
        amountMicros: 9_000_000,
        tokens: 1_000_000,
        seconds: 0,
        events: 6,
        unreported: 0,
      },
      {
        job: 'coding_agents',
        amountMicros: 0,
        tokens: 50_000,
        seconds: 0,
        events: 3,
        unreported: 2,
      },
      {
        job: 'computer_time',
        amountMicros: 5_520_000,
        tokens: 0,
        seconds: 3720,
        events: 2,
        unreported: 0,
      },
    ],
    topRuns: [
      {
        runId: 'run-2',
        at: Date.UTC(2026, 10, 2, 14, 30),
        botId: 'bot',
        chatId: 'here',
        kind: 'conversation',
        model: 'gpt-5.5',
        amountMicros: 9_000_000,
        tokens: 2400,
        metered: true,
      },
    ],
    budgets: [
      { source: 'openrouter', capMicros: 10_000_000, spentMicros: 9_000_000, state: 'warning' },
      { source: 'cloud_computer', capMicros: null, spentMicros: 5_520_000, state: 'ok' },
    ],
    fixed: [],
    workspace: { moneyMicros: 91_520_000, tokens: 2_000_000, computerSeconds: 3720, events: 20 },
    ...overrides,
  };
}

test('setting a limit sends one request with the exact body, and a reached limit says what stops', async () => {
  let saved = usage();
  const { posts } = stubFetch(async (path) => {
    if (path === '/api/v1/budgets') {
      await new Promise((resolve) => setTimeout(resolve, 20));
      saved = usage({
        budgets: [
          { source: 'openrouter', capMicros: 10_000_000, spentMicros: 9_000_000, state: 'warning' },
          {
            source: 'cloud_computer',
            capMicros: 5_000_000,
            spentMicros: 5_520_000,
            state: 'reached',
          },
        ],
      });
      return saved;
    }
    return path.startsWith('/api/v1/usage') ? saved : {};
  });
  await renderInRouter(<UsageSection />, workspaceValue(snapshot()));
  const limits = await screen.findByRole('region', { name: 'Limits per service' });
  expect(within(limits).getByText('Over 80%')).toBeTruthy();
  fireEvent.click(within(limits).getByRole('button', { name: 'Set limit' }));
  fireEvent.change(screen.getByLabelText('Cloud computers monthly limit in US dollars'), {
    target: { value: '5' },
  });
  const save = within(limits).getByRole('button', { name: 'Save' });
  fireEvent.click(save);
  fireEvent.click(save);
  await waitFor(() =>
    expect(within(limits).getByText(/of \$5\.00\. New cloud computers stop/)).toBeTruthy(),
  );
  expect(posts().filter((p) => p.path === '/api/v1/budgets')).toEqual([
    expect.objectContaining({ body: { source: 'cloud_computer', monthlyUsd: 5 } }),
  ]);
});

test('removing a monthly budget asks first and names what stops being capped (D-UI-145)', async () => {
  const { posts } = stubFetch((path) =>
    path === '/api/v1/usage'
      ? usage({
          budgets: [
            { source: 'openrouter', capMicros: 25_000_000, spentMicros: 1_000_000, state: 'ok' },
            { source: 'cloud_computer', capMicros: 5_000_000, spentMicros: 0, state: 'ok' },
          ],
        })
      : {},
  );
  await renderInRouter(<UsageSection />, workspaceValue(snapshot()));
  const limits = await screen.findByRole('region', { name: 'Limits per service' });
  const [openrouter, cloud] = within(limits).getAllByRole('button', { name: 'Remove' });
  fireEvent.click(cloud!);
  let confirm = await screen.findByRole('alertdialog');
  expect(within(confirm).getByRole('heading').textContent).toBe(
    'Remove the cloud computers monthly limit?',
  );
  expect(confirm.textContent).toContain('New cloud computers won’t stop at $5.00 any more.');
  fireEvent.click(within(confirm).getByRole('button', { name: 'Keep limit' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(posts().some((p) => p.path === '/api/v1/budgets')).toBe(false);
  fireEvent.click(openrouter!);
  confirm = await screen.findByRole('alertdialog');
  expect(confirm.textContent).toContain('Paid work won’t stop at $25.00 any more.');
  fireEvent.click(within(confirm).getByRole('button', { name: 'Remove limit' }));
  await waitFor(() =>
    expect(posts().find((p) => p.path === '/api/v1/budgets')?.body).toEqual({
      source: 'openrouter',
      monthlyUsd: null,
    }),
  );
});

test('opening Models from Usage replaces the current settings page', async () => {
  stubFetch(() => usage({ budgets: [] }));
  const { router } = await renderInRouter(
    <UsageSection />,
    workspaceValue(snapshot()),
    '/?settings=usage',
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Open Models' }));
  await waitFor(() => expect(router.state.location.href).toBe('/?settings=models'));
  expect(router.history.length).toBe(1);
});

test('the overall limit shows what it counts, including what others used on your keys', async () => {
  stubFetch(async (path) =>
    path.startsWith('/api/v1/usage')
      ? usage({
          overall: { capMicros: 30_000_000, spentMicros: 24_190_000, state: 'warning' },
          householdUse: [
            { account: 'b', name: 'Alex', source: 'openrouter', calls: 4, amountMicros: 9_670_000 },
          ],
        })
      : {},
  );
  await renderInRouter(<UsageSection />, workspaceValue(snapshot()));
  expect(await screen.findByText('Overall limit: $24.19 of $30.00')).toBeTruthy();
  expect(screen.getByText('Includes $9.67 other accounts used on your keys')).toBeTruthy();
});
