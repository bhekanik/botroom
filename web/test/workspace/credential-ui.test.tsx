import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { CredentialCard } from '@/chat/cards/CredentialCard';
import { howToLink } from '@/chat/cards/credential-words';
import { resetDecisions } from '@/decision-cards';
import { renderInRouter, snapshot, stubFetch, workspaceValue } from './harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => {
  vi.unstubAllGlobals();
  resetDecisions();
  localStorage.clear();
});

const VALUE = 'correct-horse-battery-staple';
const request = (over: Record<string, unknown> = {}) => ({
  id: 'req1',
  chatId: 'here',
  botId: 'bot',
  kind: 'new',
  status: 'pending',
  name: 'gmail_app_password',
  label: 'Gmail app password',
  purpose: 'Read mail over IMAP',
  fingerprint: 'fp1',
  created: 1893492000000,
  fields: [{ name: 'value', label: 'Gmail app password', secret: true }],
  use: { hosts: ['imap.gmail.com'], commands: ['mxr'] },
  ...over,
});

test('the card posts the value once, keeps it out of storage and clears it after saving', async () => {
  const { posts } = stubFetch((path, body) =>
    path.includes('/credential-requests/')
      ? {
          id: path.split('/').at(-2),
          status: (body as { action: string }).action === 'cancel' ? 'cancelled' : 'saved',
          name: 'gmail_app_password',
        }
      : {},
  );
  const state = snapshot({ credentialRequests: [request()] });
  const { container } = await renderInRouter(
    <CredentialCard request={state.credentialRequests[0]!} />,
    workspaceValue(state),
  );
  await screen.findByRole('button', { name: 'Save to vault' });
  const input = container.querySelector('input[data-credential-field="value"]') as HTMLInputElement;
  fireEvent.change(input, { target: { value: VALUE } });
  expect(JSON.stringify({ ...localStorage })).not.toContain(VALUE);
  expect(JSON.stringify({ ...sessionStorage })).not.toContain(VALUE);
  fireEvent.click(screen.getByRole('button', { name: 'Save to vault' }));
  fireEvent.click(screen.getByRole('button', { name: /Save to vault|Saving/ }));
  await waitFor(() => expect(posts()).toHaveLength(1));
  expect(posts()[0]).toMatchObject({
    path: '/api/v1/credential-requests/req1/answer',
    body: { chatId: 'here', fingerprint: 'fp1', action: 'save', values: { value: VALUE } },
  });
  expect(typeof (posts()[0]!.body as { actionId: string }).actionId).toBe('string');
  await waitFor(() =>
    expect(
      (container.querySelector('input[data-credential-field="value"]') as HTMLInputElement).value,
    ).toBe(''),
  );
});

test('a login request masks the password, and Cancel posts none of the typed values', async () => {
  const { posts } = stubFetch((path, body) =>
    path.includes('/credential-requests/')
      ? {
          id: path.split('/').at(-2),
          status: (body as { action: string }).action === 'cancel' ? 'cancelled' : 'saved',
          name: 'gmail_app_password',
        }
      : {},
  );
  const login = request({
    name: 'github_login',
    label: 'GitHub login',
    fields: [
      { name: 'username', label: 'GitHub username', secret: false },
      { name: 'password', label: 'GitHub password', secret: true },
    ],
  });
  const state = snapshot({ credentialRequests: [login] });
  await renderInRouter(
    <CredentialCard request={state.credentialRequests[0]!} />,
    workspaceValue(state),
  );
  expect(((await screen.findByLabelText('GitHub password')) as HTMLInputElement).type).toBe(
    'password',
  );
  fireEvent.change(screen.getByLabelText('GitHub password'), { target: { value: VALUE } });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(posts()).toHaveLength(1));
  expect(posts()[0]!.body).toEqual({
    chatId: 'here',
    fingerprint: 'fp1',
    actionId: expect.any(String),
    action: 'cancel',
  });
  expect(JSON.stringify(posts())).not.toContain(VALUE);
});

test('an existing secret is granted to the bot with one click', async () => {
  const { posts } = stubFetch((path, body) =>
    path.includes('/credential-requests/')
      ? {
          id: path.split('/').at(-2),
          status: (body as { action: string }).action === 'cancel' ? 'cancelled' : 'saved',
          name: 'gmail_app_password',
        }
      : {},
  );
  const grant = snapshot({ credentialRequests: [request({ kind: 'grant', id: 'req2' })] });
  await renderInRouter(
    <CredentialCard request={grant.credentialRequests[0]!} />,
    workspaceValue(grant),
  );
  expect(await screen.findByText('Let Researcher use Gmail app password?')).toBeTruthy();
  expect(screen.getByText('Choose whether to allow access to the saved details.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Let Researcher use this' }));
  await waitFor(() => expect(posts()).toHaveLength(1));
  expect(posts()[0]).toMatchObject({
    path: '/api/v1/credential-requests/req2/answer',
    body: { action: 'allow' },
  });
});

test('a how-to address that is not plain https is never a link', async () => {
  const state = snapshot({
    credentialRequests: [
      request({ howTo: { url: 'javascript:alert(1)', steps: ['Open the page.'] } }),
    ],
  });
  await renderInRouter(
    <CredentialCard request={state.credentialRequests[0]!} />,
    workspaceValue(state),
  );
  expect(await screen.findByText('How to get it')).toBeTruthy();
  expect(screen.queryByRole('link')).toBeNull();
  expect(howToLink('http://example.com')).toBeNull();
  expect(howToLink('https://u:p@example.com')).toBeNull();
  expect(howToLink('https://example.com/a')).toEqual({
    href: 'https://example.com/a',
    host: 'example.com',
  });
});

test('an incomplete credential receipt reloads the request without claiming success or repeating the answer', async () => {
  const { posts } = stubFetch(() => ({ id: 'req1', name: 'gmail_app_password' }));
  const refresh = vi.fn(async () => {});
  const state = snapshot({ credentialRequests: [request()] });
  const { container } = await renderInRouter(
    <CredentialCard request={state.credentialRequests[0]!} />,
    workspaceValue(state, { refresh }),
  );
  const input = container.querySelector('input[data-credential-field="value"]') as HTMLInputElement;
  fireEvent.change(input, { target: { value: VALUE } });
  fireEvent.click(within(container).getByRole('button', { name: 'Save to vault' }));
  expect(await within(container).findByText(/Couldn’t confirm the credential answer/)).toBeTruthy();
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(posts()).toHaveLength(1);
  expect(posts()[0]!.body).toMatchObject({
    chatId: 'here',
    fingerprint: 'fp1',
    actionId: expect.any(String),
    action: 'save',
    values: { value: VALUE },
  });
  expect(input.value).toBe(VALUE);
  expect(container.textContent).not.toContain('Saved to your vault');
  expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(VALUE);
});
