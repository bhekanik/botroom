import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const params = vi.hoisted(() => ({ value: {} as { botId?: string; chatId?: string } }));
const install = vi.hoisted(() => ({ value: { ios: true, installed: false } }));

vi.mock('@tanstack/react-router', () => ({ useParams: () => params.value }));
vi.mock('@/pwa', () => ({ useInstallState: () => install.value }));

const { OpenInApp } = await import('@/app/OpenInApp');

afterEach(() => {
  sessionStorage.clear();
  params.value = {};
  install.value = { ios: true, installed: false };
});

it('links an iPhone browser to the same bot and chat in the app', () => {
  params.value = { botId: 'bot 1', chatId: 'chat/2' };
  render(<OpenInApp />);
  expect(screen.getByRole('link', { name: /Open in the Botroom app/ }).getAttribute('href')).toBe(
    'botroom://chat/bot%201/chat%2F2',
  );
});

it('links to the bot when no chat is open', () => {
  params.value = { botId: 'bot-1' };
  render(<OpenInApp />);
  expect(screen.getByRole('link').getAttribute('href')).toBe('botroom://chat/bot-1');
});

it('stays away off iOS, in the installed web app and outside a bot', () => {
  params.value = { botId: 'bot-1' };
  install.value = { ios: false, installed: false };
  const { rerender } = render(<OpenInApp />);
  expect(screen.queryByRole('link')).toBeNull();
  install.value = { ios: true, installed: true };
  rerender(<OpenInApp />);
  expect(screen.queryByRole('link')).toBeNull();
  install.value = { ios: true, installed: false };
  params.value = {};
  rerender(<OpenInApp />);
  expect(screen.queryByRole('link')).toBeNull();
});

it('hides for the rest of the visit once dismissed', () => {
  params.value = { botId: 'bot-1' };
  const { unmount } = render(<OpenInApp />);
  fireEvent.click(screen.getByRole('button', { name: 'Hide the Botroom app link' }));
  expect(screen.queryByRole('link')).toBeNull();
  unmount();
  render(<OpenInApp />);
  expect(screen.queryByRole('link')).toBeNull();
});
