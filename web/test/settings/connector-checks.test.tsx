import { afterEach, expect, test, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { ToolsSection } from '@/settings/ToolsSection';
import { renderWorkspace, snapshot, stubFetch, v1, workspaceValue } from '../workspace/harness';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const row = (service: string, label: string) => ({
  workerId: 'w1',
  computer: 'Studio Mac',
  email: 'owner@example.com',
  service,
  label,
  code: 'sign_in_expired',
  message: 'Google sign-in on Studio Mac expired.',
  fix: 'Sign in again, then ask again.',
  link: '',
  checked: 1,
});

test('one account on one computer shows as one row, and Dismiss sends that pair', async () => {
  const { calls } = stubFetch(
    v1((path) =>
      path === '/api/v1/connectors/check/dismiss'
        ? { workerId: 'w1', email: 'owner@example.com', dismissed: 3 }
        : {},
    ),
  );
  renderWorkspace(
    <ToolsSection go={() => {}} />,
    workspaceValue(
      snapshot({
        connectorChecks: [
          row('calendar', 'Google Calendar'),
          row('drive', 'Google Drive'),
          row('sheets', 'Google Sheets'),
        ],
      }),
    ),
  );
  expect(screen.getAllByText('owner@example.com · Studio Mac')).toHaveLength(1);
  expect(
    screen.getByText(
      'Google Calendar, Google Drive and Google Sheets: Google sign-in on Studio Mac expired. Sign in again, then select Check again.',
    ),
  ).toBeTruthy();
  fireEvent.click(
    screen.getByRole('button', { name: 'Dismiss the owner@example.com warning on Studio Mac' }),
  );
  await waitFor(() =>
    expect(calls.find((call) => call.path === '/api/v1/connectors/check/dismiss')?.body).toEqual({
      workerId: 'w1',
      email: 'owner@example.com',
    }),
  );
});
