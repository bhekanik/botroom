import { afterEach, expect, test, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { ProvidersList } from '@/settings/ProvidersList';
import {
  renderWorkspace,
  snapshot,
  stubFetch as stubRaw,
  workspaceValue,
  v1Only,
} from '../workspace/harness';

const stubFetch = (respond: Parameters<typeof v1Only>[0] = () => ({})) => stubRaw(v1Only(respond));

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => {
  vi.unstubAllGlobals();
});

const model = (id: string, enabled = true) => ({
  id,
  enabled,
  manual: false,
  contextWindow: null,
  vision: false,
});
const own = {
  id: 'custom-0123456789',
  name: 'Home gateway',
  mine: true,
  filter: ['openrouter/*'],
  fetched: 1,
  baseUrl: 'https://ai.example.com/v1',
  reachVia: null,
  keyless: false,
  key: { last4: '1234', readable: true, updated: 1 },
  householdCanUse: true,
  models: [model('openrouter/x-ai/grok-4.7')],
};

test('Test connection names the URL and saves nothing; Save then adds the provider with its key', async () => {
  let saved = false;
  const { posts } = stubFetch((path, body) => {
    if (path === '/api/v1/providers/custom' && body !== undefined) return own;
    if (path === '/api/v1/providers/custom')
      return { providers: saved ? [own] : [], limit: 5, storage: true };
    if (path === '/api/v1/providers/custom/test')
      return {
        url: 'https://ai.example.com/v1/models',
        count: 4,
        models: ['openrouter/x-ai/grok-4.7'],
      };
    return {};
  });
  renderWorkspace(<ProvidersList />, workspaceValue(snapshot()));
  fireEvent.click(await screen.findByRole('button', { name: 'Add provider' }));
  fireEvent.click(screen.getByRole('button', { name: 'OpenAI-compatible' }));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Home gateway' } });
  fireEvent.change(screen.getByLabelText('Base URL'), {
    target: { value: 'https://ai.example.com/v1' },
  });
  fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'sk-secret-1234' } });
  fireEvent.change(screen.getByLabelText(/Model filter/), { target: { value: 'openrouter/*' } });
  fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));
  expect(
    await screen.findByText(
      /Reached https:\/\/ai\.example\.com\/v1\/models\. It lists 4 models; 1 match your filter/,
    ),
  ).toBeTruthy();
  expect(posts().filter((call) => call.path === '/api/v1/providers/custom' && call.body)).toEqual(
    [],
  );

  saved = true;
  fireEvent.click(screen.getByRole('button', { name: 'Save provider' }));
  expect(await screen.findByText('Saved, ending 1234.')).toBeTruthy();
  expect(posts().filter((call) => call.path === '/api/v1/providers/custom' && call.body)).toEqual([
    expect.objectContaining({
      body: expect.objectContaining({
        name: 'Home gateway',
        key: 'sk-secret-1234',
        filter: 'openrouter/*',
      }),
    }),
  ]);
});
