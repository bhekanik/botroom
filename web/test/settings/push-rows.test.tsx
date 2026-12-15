import { afterEach, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PushRows } from '@/settings/PushRows';

const notifications = vi.hoisted(() => ({
  enablePush: vi.fn(),
  renewPush: vi.fn(),
  disablePush: vi.fn(),
  sendTestPush: vi.fn(),
  pushSupported: () => true,
}));
vi.mock('@/notifications', () => notifications);
vi.mock('@/pwa', () => ({ useInstallState: () => ({ ios: false, installed: false }) }));

afterEach(() => {
  vi.clearAllMocks();
});

test('a browser that kept its subscription shows on only after this sign-in registers it again', async () => {
  notifications.renewPush.mockResolvedValue(true);
  render(<PushRows />);
  expect(await screen.findByRole('button', { name: 'Turn off' })).toBeTruthy();
  expect(notifications.renewPush).toHaveBeenCalledTimes(1);
  expect(notifications.enablePush).not.toHaveBeenCalled();
});

test('a browser the server does not take again shows off, and opening Settings never asks for permission', async () => {
  notifications.renewPush.mockResolvedValue(false);
  render(<PushRows />);
  expect(await screen.findByRole('button', { name: 'Enable' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Turn off' })).toBeNull();
  expect(notifications.enablePush).not.toHaveBeenCalled();
});
