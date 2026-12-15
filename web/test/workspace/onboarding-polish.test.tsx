import { afterEach, expect, test, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { hasAvailableComputerHost, type Cloud } from '@/data';
import { OnboardingProviders } from '@/settings/OnboardingProviders';
import { InstallGroup } from '@/settings/InstallGroup';
import { disconnectedOpenRouter } from '../settings/openrouter-fixtures';
import { disconnectedSubscription } from '../settings/subscription-fixtures';
import { renderWorkspace, snapshot, stubFetch, workspaceValue } from './harness';

afterEach(() => {
  vi.unstubAllGlobals();
});

test('hasAvailableComputerHost distinguishes persistent worker-backed cloud with zero online hosts from ready hosts', () => {
  const persistentEmpty = {
    enabled: true,
    persistent: true,
    computers: [],
    jobs: [],
    budget: null,
    notice: '',
  } as unknown as Cloud;
  const e2bCloud = {
    enabled: true,
    persistent: false,
    computers: [],
    jobs: [],
    budget: null,
    notice: '',
  } as unknown as Cloud;
  expect(hasAvailableComputerHost([], persistentEmpty)).toBe(false);
  expect(hasAvailableComputerHost([{ online: false, revoked: false }], persistentEmpty)).toBe(
    false,
  );
  expect(hasAvailableComputerHost([{ online: true, revoked: true }], persistentEmpty)).toBe(false);
  expect(hasAvailableComputerHost([{ online: true, revoked: false }], persistentEmpty)).toBe(true);
  expect(hasAvailableComputerHost([], e2bCloud)).toBe(true);
});

test('switching custom provider preset resets the name field and surfaces zero-model Ollama guidance', async () => {
  stubFetch((path) => {
    if (path === '/api/v1/providers/subscription') return disconnectedSubscription;
    if (path === '/api/v1/providers/openrouter') return disconnectedOpenRouter;
    if (path === '/api/v1/providers/custom')
      return {
        storage: true,
        limit: 5,
        providers: [
          {
            id: 'local-ollama',
            name: 'Ollama',
            filter: [],
            fetched: 1,
            models: [],
            mine: true,
            baseUrl: 'http://127.0.0.1:11434/v1',
            reachVia: null,
            keyless: true,
            key: null,
          },
        ],
      };
    return {};
  });
  const state = snapshot({ bots: [], chats: [], models: [], preferred: null });
  renderWorkspace(<OnboardingProviders />, workspaceValue(state));

  expect(await screen.findByText(/no models were found yet/i)).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
  const nameInput = (await screen.findByLabelText('Name')) as HTMLInputElement;
  expect(nameInput.value).toBe('Ollama');

  fireEvent.click(screen.getByRole('tab', { name: 'OpenAI-compatible' }));
  await waitFor(() =>
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).not.toBe('Ollama'),
  );
});

test('InstallGroup does not tell desktop browsers they are on Android and shows the server address', () => {
  const state = snapshot();
  renderWorkspace(<InstallGroup />, workspaceValue(state));
  expect(screen.queryByText('On Android')).toBeNull();
  expect(screen.getByText('Server address')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Copy' })).toBeTruthy();
});
