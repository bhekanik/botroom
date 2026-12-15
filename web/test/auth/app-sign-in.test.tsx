import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AppSignIn } from '@/auth/AppSignIn';
import { rememberAppSignIn } from '@/auth/app-handoff';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
const addPasskey = vi.fn();
vi.mock('@/auth/auth-client', () => ({
  authClient: { passkey: { addPasskey } },
}));

const challenge = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
const page = `/app-sign-in?challenge=${challenge}&state=abc`;
const stale = 'This sign-in took too long. Close this and try again from the app.';

beforeEach(() => {
  history.replaceState(null, '', page);
  sessionStorage.clear();
  addPasskey.mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function server() {
  const paths: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) => {
      paths.push(path);
      if (path === '/api/access')
        return Response.json({
          user: { id: 'sam', name: 'Sam Rivera', email: 'sam@example.test' },
        });
      if (path === '/api/auth/app-handoff')
        return Response.json({ message: stale }, { status: 403 });
      return Response.json({});
    }),
  );
  return paths;
}

test('a browser that was signed in before the link came is not handed off or signed out', async () => {
  const paths = server();
  render(<AppSignIn />);
  expect(await screen.findByRole('heading', { name: 'Sign in from the app' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  expect(paths).toEqual(['/api/access']);
});

test('the sheet’s own sign-in asks, explains a refusal, and Cancel signs only it out', async () => {
  rememberAppSignIn(page);
  const paths = server();
  render(<AppSignIn />);
  expect(await screen.findByRole('heading', { name: 'Sign in to the app?' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(await screen.findByText(stale)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(paths).toContain('/api/auth/sign-out'));
  expect(sessionStorage.length).toBe(0);
});

test('a sign-in for another link does not count as this sheet’s', async () => {
  rememberAppSignIn(`/app-sign-in?challenge=${challenge}&state=other`);
  server();
  render(<AppSignIn />);
  expect(await screen.findByRole('heading', { name: 'Sign in from the app' })).toBeTruthy();
});

test('registration refuses to add a key for a different account', async () => {
  const registration = page + '&addPasskeyFor=alex';
  history.replaceState(null, '', registration);
  rememberAppSignIn(registration);
  const paths = server();
  render(<AppSignIn />);
  expect(
    await screen.findByRole('heading', { name: 'You signed in to a different account' }),
  ).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Add passkey' })).toBeNull();
  expect(addPasskey).not.toHaveBeenCalled();
  expect(paths).toEqual(['/api/access']);
});

test('registration requires a separate action and reports a refused passkey', async () => {
  const registration = page + '&addPasskeyFor=sam';
  history.replaceState(null, '', registration);
  rememberAppSignIn(registration);
  const paths = server();
  addPasskey.mockResolvedValue({ error: { message: 'The device refused the passkey.' } });
  render(<AppSignIn />);
  expect(await screen.findByRole('heading', { name: 'Add a passkey?' })).toBeTruthy();
  expect(addPasskey).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Add passkey' }));
  expect((await screen.findByRole('alert')).textContent).toBe('The device refused the passkey.');
  expect(addPasskey).toHaveBeenCalledTimes(1);
  expect(paths).toEqual(['/api/access']);
});
