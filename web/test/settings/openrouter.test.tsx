import { afterEach, expect, test, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { ProvidersList } from '@/settings/ProvidersList';
import { ModelsSection } from '@/settings/ModelsSection';
import type { PaidModel } from '@/data/openrouter-data';
import { disconnectedOpenRouter } from './openrouter-fixtures';
import { disconnectedSubscription } from './subscription-fixtures';
import {
  renderWorkspace,
  snapshot,
  stubFetch as stubRaw,
  workspaceValue,
  v1Only,
} from '../workspace/harness';

const stubFetch = (respond: Parameters<typeof v1Only>[0] = () => ({})) =>
  stubRaw(
    v1Only((path, body) =>
      path === '/api/v1/providers/custom'
        ? { providers: [], limit: 5, storage: true }
        : path === '/api/v1/providers/subscription'
          ? disconnectedSubscription
          : respond(path, body),
    ),
  );

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => {
  vi.unstubAllGlobals();
});

const KEY = ['sk', 'or', 'v1', 'a'.repeat(60) + '1234'].join('-');
const paid = (
  id: string,
  name: string,
  lab: string,
  tier: string | null,
  extra: Record<string, unknown> = {},
): PaidModel => ({
  provider: 'openrouter',
  id,
  name,
  lab,
  tier,
  input: ['text', 'image'],
  payPerUse: true,
  price: { input: 0.1, output: 0.5 },
  hidden: false,
  enabled: tier !== null,
  created: 1,
  contextWindow: null,
  ...extra,
});
const MODELS = {
  ranking: 'curated',
  curated: [
    paid('openai/gpt-6-luna', 'GPT-6 Luna', 'OpenAI', 'fast'),
    paid('anthropic/claude-haiku-5.5', 'Claude Haiku 5.5', 'Anthropic', 'fast'),
    paid('anthropic/claude-opus-5.5', 'Claude Opus 5.5', 'Anthropic', 'strongest', {
      price: { input: 4, output: 20 },
    }),
  ],
  others: [
    paid('anthropic/claude-sonnet-4.6', 'Claude Sonnet 4.6', 'Anthropic', null),
    paid('google/gemini-3.1-pro-preview', 'Gemini 3.1 Pro Preview', 'Google', null, {
      hidden: true,
    }),
    paid('constructor', 'constructor', 'Odd', null),
  ],
};
const connected = (extra: Record<string, unknown> = {}) => ({
  ...disconnectedOpenRouter,
  connected: true,
  readable: true,
  last4: '1234',
  storage: true,
  monthlyCapMicros: null,
  spend: { amountMicros: 3500, reservedMicros: 0, from: 0, currency: 'USD' },
  models: MODELS,
  modelsError: null,
  ...extra,
});
const empty = disconnectedOpenRouter;

test('adding a key: validated by the server, only the last four shown, one request on double click', async () => {
  let saved = false;
  const { posts } = stubFetch((path) => {
    if (path === '/api/v1/providers/openrouter') return saved ? connected() : empty;
    if (path === '/api/v1/providers/openrouter/key') {
      saved = true;
      return connected();
    }
    return {};
  });
  renderWorkspace(<ProvidersList />, workspaceValue(snapshot()));
  fireEvent.click(await screen.findByRole('button', { name: 'Add your key' }));
  const field = screen.getByLabelText('OpenRouter API key') as HTMLInputElement;
  expect(field.type).toBe('password');
  fireEvent.change(field, { target: { value: KEY } });
  const save = screen.getByRole('button', { name: 'Check and save' });
  fireEvent.click(save);
  fireEvent.click(save);
  expect(await screen.findByText(/Key ending 1234/)).toBeTruthy();
  expect(posts().filter((c) => c.path === '/api/v1/providers/openrouter/key')).toEqual([
    expect.objectContaining({ body: { key: KEY } }),
  ]);
  expect(document.body.innerHTML.includes(KEY)).toBe(false);
});

test('removing a key asks first and says nothing switches to the subscription', async () => {
  const { posts } = stubFetch((path) =>
    path === '/api/v1/providers/openrouter'
      ? connected()
      : path === '/api/v1/providers/openrouter/key/remove'
        ? empty
        : {},
  );
  renderWorkspace(<ProvidersList />, workspaceValue(snapshot()));
  fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
  expect(await screen.findByText(/Nothing switches to your subscription/)).toBeTruthy();
  expect(posts().some((c) => c.path === '/api/v1/providers/openrouter/key/remove')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Remove key' }));
  await waitFor(() =>
    expect(posts().some((c) => c.path === '/api/v1/providers/openrouter/key/remove')).toBe(true),
  );
  expect(await screen.findByRole('button', { name: 'Add your key' })).toBeTruthy();
});

const STATE_MODELS = [
  {
    provider: 'openai',
    id: 'gpt-5.5',
    name: 'GPT-5.5',
    curated: true,
    visible: true,
    older: false,
  },
  {
    provider: 'openrouter',
    id: 'anthropic/claude-haiku-5.5',
    name: 'Claude Haiku 5.5',
    lab: 'Anthropic',
    tier: 'fast',
    payPerUse: true,
    price: { input: 0.1, output: 0.5 },
    curated: true,
    visible: true,
    older: false,
    input: ['text', 'image'],
  },
];

test('workspace-wide pickers never let someone’s pay-per-use model be chosen', async () => {
  const { posts } = stubFetch((path) =>
    path === '/api/v1/providers/openrouter'
      ? empty
      : path.startsWith('/api/v1/models/settings/') || path.includes('new_bot')
        ? { revision: 1 }
        : {},
  );
  const settings = {
    picker: { show: [], hide: [], revision: 1 },
    jobs: Object.fromEntries(
      ['new_bot', 'dream'].map((job) => [
        job,
        {
          source: 'automatic',
          unavailable: false,
          revision: 0,
          model: { provider: 'openai', id: 'gpt-5.5', name: 'GPT-5.5' },
          chosen: null,
        },
      ]),
    ),
  };
  renderWorkspace(
    <ModelsSection />,
    workspaceValue(snapshot({ models: STATE_MODELS, modelSettings: settings })),
  );
  const pickers = await screen.findByRole('region', { name: 'ChatGPT' });
  expect(within(pickers).queryByText('Claude Haiku 5.5')).toBeNull();
  expect(within(pickers).getByText('GPT-5.5')).toBeTruthy();
  const writes = () => posts().filter((call) => call.body !== undefined);
  fireEvent.click(screen.getByRole('combobox', { name: 'New bots model' }));
  const paidOption = await screen.findByRole('option', { name: /Claude Haiku 5\.5/ });
  expect(paidOption.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(paidOption);
  expect(writes()).toEqual([]);
  fireEvent.click(screen.getByRole('option', { name: /^GPT-5\.5/ }));
  await waitFor(() =>
    expect(writes().map((call) => call.body)).toEqual([
      { value: { provider: 'openai', model: 'gpt-5.5' }, expectedRevision: 0 },
    ]),
  );
});
