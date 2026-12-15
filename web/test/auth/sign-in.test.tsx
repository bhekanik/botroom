import { afterEach, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SignIn } from '@/auth/SignIn';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => {
  vi.unstubAllGlobals();
});
const TOKEN = 'a'.repeat(40);

type Call = { path: string; init?: RequestInit };
function server(accepts: string) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      calls.push({ path, init });
      const header = (init?.headers as Record<string, string> | undefined)?.[
        'x-botroom-setup-token'
      ];
      if (path === '/api/access')
        return header === accepts
          ? Response.json({
              user: null,
              setupRequired: true,
              setup: true,
              setupMode: 'token',
              setupEmail: 'owner@example.com',
            })
          : Response.json({
              user: null,
              setupRequired: true,
              setup: false,
              setupMode: 'token',
              setupEmail: null,
            });
      return Response.json({});
    }),
  );
  return calls;
}

test('a right token unlocks setup and rides only in the header of the access check and registration', async () => {
  const calls = server(TOKEN);
  localStorage.setItem('botroom-cache-epoch', 'before');
  render(<SignIn />);
  const tokenField = await screen.findByLabelText('Setup token');
  expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
  fireEvent.change(tokenField, { target: { value: TOKEN } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  fireEvent.change(await screen.findByLabelText('Your name'), { target: { value: 'Owner' } });
  fireEvent.change(screen.getByLabelText('Password'), {
    target: { value: 'correct horse battery' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
  await waitFor(() => expect(calls.some((c) => c.path === '/api/access/register')).toBe(true));
  for (const call of calls.filter(
    (c) => c.init?.headers && (c.init.headers as Record<string, string>)['x-botroom-setup-token'],
  )) {
    expect(call.path).not.toContain(TOKEN);
    expect(String(call.init?.body ?? '')).not.toContain(TOKEN);
  }
  expect(
    (calls.find((c) => c.path === '/api/access/register')!.init!.headers as Record<string, string>)[
      'x-botroom-setup-token'
    ],
  ).toBe(TOKEN);
  expect(window.location.href).not.toContain(TOKEN);
  await waitFor(() => expect(localStorage.getItem('botroom-cache-epoch')).not.toBe('before'));
});

test('local setup without a preset email lets the owner type their own email and sends it to register', async () => {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      calls.push({ path, init });
      if (path === '/api/access')
        return Response.json({
          user: null,
          setupRequired: true,
          setup: true,
          setupEmail: null,
        });
      return Response.json({});
    }),
  );
  render(<SignIn />);
  const emailField = (await screen.findByLabelText('Email')) as HTMLInputElement;
  expect(emailField.readOnly).toBe(false);
  fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'BK' } });
  fireEvent.change(emailField, { target: { value: 'bk@example.com' } });
  fireEvent.change(screen.getByLabelText('Password'), {
    target: { value: 'correct horse battery' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
  await waitFor(() => expect(calls.some((c) => c.path === '/api/access/register')).toBe(true));
  const register = calls.find((c) => c.path === '/api/access/register')!;
  expect(JSON.parse(String(register.init?.body))).toEqual({
    name: 'BK',
    email: 'bk@example.com',
    password: 'correct horse battery',
  });
});

test('account setup shows step progress, password visibility toggle, and 12-character meter', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) => {
      if (path === '/api/access')
        return Response.json({
          user: null,
          setupRequired: true,
          setup: true,
          setupEmail: 'bk@example.com',
        });
      return Response.json({});
    }),
  );
  render(<SignIn />);
  const password = (await screen.findByLabelText('Password')) as HTMLInputElement;
  expect(screen.getByRole('navigation', { name: 'Setup progress' })).toBeTruthy();
  expect(password.type).toBe('password');
  expect(screen.getByText('0/12 characters')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
  expect(password.type).toBe('text');
  fireEvent.click(screen.getByRole('button', { name: 'Hide password' }));
  expect(password.type).toBe('password');

  fireEvent.change(password, { target: { value: 'short' } });
  expect(screen.getByText('5/12 characters')).toBeTruthy();
  fireEvent.change(password, { target: { value: 'twelve-or-more-chars' } });
  expect(screen.getByText('12+ characters')).toBeTruthy();
});

test('non-token setupRequired modes show tailored setup guidance instead of the token form', async () => {
  const cases: { mode: 'tailscale' | 'local' | 'disabled'; heading: string }[] = [
    { mode: 'tailscale', heading: 'Open from the owner’s Tailscale account' },
    { mode: 'local', heading: 'Finish setup on the server' },
    { mode: 'disabled', heading: 'First-time setup is turned off' },
  ];
  for (const item of cases) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string) => {
        if (path === '/api/access')
          return Response.json({
            user: null,
            setupRequired: true,
            setup: false,
            setupMode: item.mode,
            setupEmail: null,
          });
        return Response.json({});
      }),
    );
    const { unmount } = render(<SignIn />);
    expect(await screen.findByText(item.heading)).toBeTruthy();
    expect(screen.queryByLabelText('Setup token')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy();
    unmount();
  }
});
