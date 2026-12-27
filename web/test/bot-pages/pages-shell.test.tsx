import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Shell } from '@/pages-shell/Shell';
import { navigation } from '@/pages-shell/shell-api';
import { stubFetch } from '../workspace/harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => <span /> }));
const reload = vi.spyOn(navigation, 'reload').mockImplementation(() => undefined);
const go = vi.spyOn(navigation, 'go').mockImplementation(() => undefined);
beforeEach(() => {
  reload.mockClear();
  go.mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.getElementById('d')?.remove();
  document.getElementById('frame')?.remove();
});

const DAY = 86_400_000;
const embed = (over: Record<string, unknown> = {}) => {
  document.getElementById('d')?.remove();
  document.getElementById('frame')?.remove();
  const script = document.createElement('script');
  script.type = 'application/json';
  script.id = 'd';
  script.textContent = JSON.stringify({
    prefix: '',
    title: 'Three laptops compared',
    botName: 'DevBot',
    version: 3,
    pinned: false,
    scriptsOff: true,
    marked: true,
    keep: false,
    expiresAt: Date.now() + 20 * DAY,
    expiresText: '2 December',
    visibility: 'owner',
    canManage: true,
    manageUrl: null,
    networkAllowed: true,
    versions: [
      { version: 3, current: true, created: Date.now() },
      { version: 2, current: false, created: Date.now() - 2 * DAY },
    ],
    frame: '/_c/tok/index.html',
    ...over,
  });
  document.body.append(script);
  const iframe = document.createElement('iframe');
  iframe.id = 'frame';
  iframe.setAttribute('sandbox', over.scriptsOff === false ? 'allow-scripts' : '');
  iframe.dataset.src = String(over.frame ?? '/_c/tok/index.html');
  document.body.append(iframe);
};
const menu = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Page actions' }));
};
const posted = (calls: { path: string; body: unknown }[], path: string) =>
  calls.filter((c) => c.path === path);
const frame = () => document.getElementById('frame') as HTMLIFrameElement;

test('turning scripts on asks first, defaults to keeping them off, and applies to this version only', async () => {
  embed();
  const { calls } = stubFetch();
  render(<Shell />);
  await menu();
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Turn scripts on…' }));
  const dialog = await screen.findByRole('alertdialog');
  expect(dialog.textContent).toContain('DevBot made this page after reading outside content');
  expect(dialog.textContent).toContain('Version 3 only');
  await waitFor(() => expect(document.activeElement?.textContent).toBe('Keep scripts off'));
  expect(posted(calls, '/_a/scripts')).toHaveLength(0);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Turn scripts on' }));
  await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  expect(posted(calls, '/_a/scripts')[0]!.body).toEqual({ version: 3, on: true });
});

test('a link the page sends shows its full address first, and only http(s) counts', async () => {
  embed({ scriptsOff: false });
  stubFetch();
  let received: MessagePort | null = null;
  render(<Shell />);
  await screen.findByRole('banner');
  const win = frame().contentWindow!;
  vi.spyOn(win, 'postMessage').mockImplementation(
    (message: unknown, _target?: unknown, transfer?: unknown) => {
      if ((message as { type?: string })?.type === 'botroom-page-port')
        received = (transfer as MessagePort[])[0]!;
    },
  );
  fireEvent.load(frame());
  expect(received).toBeTruthy();
  const port = received as unknown as MessagePort;
  const talk = async (data: unknown) => {
    port.postMessage(data);
    await new Promise((r) => setTimeout(r, 20));
  };
  await talk({ type: 'link', href: 'javascript:alert(1)' });
  expect(screen.queryByText(/javascript:/)).toBeNull();
  await talk({ type: 'link', href: 'https://example.com/report?x=1' });
  expect(await screen.findByText('https://example.com/report?x=1')).toBeTruthy();
  const open = screen.getByRole('link', { name: /Open/ });
  expect(open.getAttribute('href')).toBe('https://example.com/report?x=1');
  expect(open.getAttribute('rel')).toBe('noopener noreferrer');
});

test('a page with no script is given no channel: its links that leave the tree are text', async () => {
  embed({ scriptsOff: true });
  stubFetch();
  render(<Shell />);
  await screen.findByRole('banner');
  const spy = vi.spyOn(frame().contentWindow!, 'postMessage');
  fireEvent.load(frame());
  expect(spy).not.toHaveBeenCalled();
});

test('reopening the same page version reuses its source', async () => {
  embed();
  const fetch = vi.fn(async (_path: string) => new Response('saved source'));
  vi.stubGlobal('fetch', fetch);
  render(<Shell />);
  const open = async () => {
    await menu();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'View source' }));
    return screen.findByText('saved source');
  };
  const first = await open();
  fireEvent.keyDown(first, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await open();
  expect(fetch.mock.calls.filter(([path]) => String(path).includes('/_a/source'))).toHaveLength(1);
});
