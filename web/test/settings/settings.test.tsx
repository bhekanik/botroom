import { trustFixture } from '../workspace/trust-fixture';
import { ChatGPTRows } from '@/settings/ChatGPTRows';
import { disconnectedSubscription } from './subscription-fixtures';
import { disconnectedOpenRouter } from './openrouter-fixtures';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { AddComputer } from '@/settings/AddComputer';
import { ModelsSection } from '@/settings/ModelsSection';
import { notifications } from '@/notifications/notifications';
import { SafetySection } from '@/settings/SafetySection';
import {
  renderWorkspace,
  snapshot,
  stubFetch as stubRaw,
  v1,
  v1Error,
  workspaceValue,
} from '../workspace/harness';

const stubFetch = (respond: Parameters<typeof stubRaw>[0] = () => ({})) =>
  stubRaw((path, body) =>
    path === '/api/v1/providers/custom'
      ? { providers: [], limit: 5, storage: true }
      : path === '/api/v1/providers/openrouter'
        ? disconnectedOpenRouter
        : respond(path, body),
  );

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  notifications.reset();
});

const POLICY = {
  revision: 7,
  catalog: {
    file_write: { default: 'ask', fields: ['workspaceId', 'path', 'pathPrefix'] },
    inspect: { default: 'allow', fields: ['resource'] },
  },
  rules: [
    {
      id: 'r1',
      rule: {
        scope: 'global',
        botId: 'bot',
        action: 'file_write',
        decision: 'allow',
        workspaceId: 'scratch',
        path: 'note',
      },
    },
  ],
  audit: [],
};

test('the policy editor saves classic’s body with the captured revision and tests the saved policy', async () => {
  const { posts } = stubFetch(
    v1((path) =>
      path === '/api/v1/policy/test'
        ? { decision: 'deny', reason: 'Matched', ruleId: 'r2', revision: 8 }
        : { revision: 8 },
    ),
  );
  const state = snapshot({ policy: POLICY });
  const value = workspaceValue(state);
  renderWorkspace(<SafetySection go={() => {}} />, value);
  expect(screen.getByText(/Allow without asking · Change a file on a computer/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'New rule' }));
  fireEvent.change(screen.getByLabelText('Folder'), { target: { value: 'scratch' } });
  fireEvent.change(screen.getByLabelText('File path'), { target: { value: 'docs/a.md' } });
  fireEvent.click(screen.getByRole('button', { name: 'Test' }));
  await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/^Deny: Matched/));
  const save = screen.getByRole('button', { name: 'Save rule' });
  fireEvent.click(save);
  fireEvent.click(save);
  await waitFor(() =>
    expect(posts().filter((c) => c.path === '/api/v1/policy/rules')).toHaveLength(1),
  );
  const policyPosts = posts().filter((c) => c.path.startsWith('/api/v1/policy'));
  expect(policyPosts[0]).toEqual(
    expect.objectContaining({
      path: '/api/v1/policy/test',
      body: {
        botId: 'bot',
        effect: { action: 'file_write', workspaceId: 'scratch', path: 'docs/a.md' },
      },
    }),
  );
  expect(policyPosts[1]!.body).toEqual({
    rule: {
      scope: 'global',
      action: 'file_write',
      decision: 'ask',
      workspaceId: 'scratch',
      path: 'docs/a.md',
    },
    expectedRevision: 7,
  });
});

test('Safety retries only computer details and keeps the route to Computers', async () => {
  let failed = true;
  const worker = {
    id: 'w1',
    name: 'Studio',
    online: true,
    revoked: false,
    activeJobs: 0,
    seen: 1,
    access: 'ask',
    capabilities: ['exec:general'],
    botIds: ['*'],
    inventory: { platform: 'linux', capabilities: ['exec:general'] },
  };
  const { calls } = stubFetch((path) => {
    if (path === '/api/v1/trust') return trustFixture();
    if (path === '/api/v1/trust/computers') {
      return failed
        ? v1Error('Unavailable')
        : { computers: [{ ...worker, boundaries: ['approval-only'] }] };
    }
    return {};
  });
  const go = vi.fn();
  renderWorkspace(
    <SafetySection go={go} />,
    workspaceValue(snapshot({ policy: POLICY, workers: [worker] })),
  );
  await screen.findByText('Couldn’t check computer access details.');
  fireEvent.click(screen.getByRole('button', { name: /Studio/ }));
  expect(go).toHaveBeenCalledWith('computers');
  failed = false;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await screen.findByText(/Your approval is the boundary/);
  expect(screen.queryByText('Couldn’t check computer access details.')).toBeNull();
  expect(calls.filter((call) => call.path === '/api/v1/trust/computers')).toHaveLength(2);
  expect(calls.filter((call) => call.path === '/api/v1/trust')).toHaveLength(1);
});

test('ChatGPT waits for a connection check and retries a failed read without starting sign-in', async () => {
  let failed = true;
  const { calls } = stubFetch(() => (failed ? v1Error('Unavailable') : disconnectedSubscription));
  renderWorkspace(<ChatGPTRows />, workspaceValue(snapshot()));
  expect(screen.getByText('Checking your connection…')).toBeTruthy();
  expect(screen.queryByText('Sign in with ChatGPT')).toBeNull();
  await screen.findByText('Couldn’t check your connection.');
  expect(screen.queryByText('Sign in with ChatGPT')).toBeNull();
  failed = false;
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await screen.findByRole('button', { name: 'Sign in with ChatGPT' });
  expect(calls.map(({ path }) => path)).toEqual([
    '/api/v1/providers/subscription',
    '/api/v1/providers/subscription',
  ]);
  expect(calls.every(({ body }) => !body)).toBe(true);
});

test('ChatGPT sign-in sends the current flow and prompt, and clears the pasted callback', async () => {
  const flow = {
    id: 'f1',
    status: 'pending',
    expires: Date.now() + 60_000,
    url: 'javascript:alert(1)',
    prompt: { id: 'p1', message: 'm', placeholder: 'http://127.0.0.1:1455/auth/callback?...' },
  };
  const { posts } = stubFetch((path, body) =>
    path === '/api/v1/providers/subscription' && !body
      ? { data: { ...disconnectedSubscription, flow } }
      : path.endsWith('/respond')
        ? { data: { submitted: true } }
        : path.endsWith('/cancel')
          ? {
              data: {
                provider: 'openai',
                method: 'chatgpt',
                flow: { ...flow, status: 'cancelled' },
              },
            }
          : { data: {} },
  );
  renderWorkspace(<ModelsSection />, workspaceValue(snapshot()));
  const field = await screen.findByPlaceholderText(/auth\/callback/);
  expect(screen.queryByRole('link', { name: /Continue on OpenAI/ })).toBeNull();
  fireEvent.change(field, { target: { value: 'http://127.0.0.1:1455/auth/callback?code=x' } });
  fireEvent.click(screen.getByRole('button', { name: 'Finish sign-in' }));
  expect((field as HTMLInputElement).value).toBe('');
  await waitFor(() =>
    expect(
      posts().find((c) => c.path === '/api/v1/providers/subscription/flows/f1/respond'),
    ).toBeTruthy(),
  );
  expect(
    posts().find((c) => c.path === '/api/v1/providers/subscription/flows/f1/respond')!.body,
  ).toEqual({ promptId: 'p1', value: 'http://127.0.0.1:1455/auth/callback?code=x' });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel sign-in' }));
  await waitFor(() =>
    expect(
      posts().find((c) => c.path === '/api/v1/providers/subscription/flows/f1/cancel')!.body,
    ).toEqual({}),
  );
});

test('Sign out asks first, says what stops working, posts once and waits for the server before showing Sign in (D-UI-351)', async () => {
  let connected = true;
  let release: () => void = () => {};
  const { posts } = stubFetch((path, body) => {
    if (path === '/api/v1/providers/subscription' && !body)
      return { data: { ...disconnectedSubscription, connected } };
    if (path === '/api/v1/providers/subscription/sign-out')
      return new Promise((resolve) => {
        release = () => {
          connected = false;
          resolve({ data: { connected: false, models: [] } });
        };
      });
    return { data: {} };
  });
  renderWorkspace(<ModelsSection />, workspaceValue(snapshot()));
  fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
  const confirm = await screen.findByRole('alertdialog', { name: 'Sign out of ChatGPT?' });
  expect(confirm.textContent).toContain(
    'Your bots stop using your ChatGPT subscription; same-model routes and your fallback list take over.',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Stay signed in' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(posts().filter((c) => c.path === '/api/v1/providers/subscription/sign-out')).toHaveLength(
    0,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  const action = within(await screen.findByRole('alertdialog')).getByRole('button', {
    name: 'Sign out',
  });
  fireEvent.click(action);
  await waitFor(() =>
    expect(
      posts().filter((c) => c.path === '/api/v1/providers/subscription/sign-out'),
    ).toHaveLength(1),
  );
  expect(screen.getByRole('button', { name: 'Sign out' }).hasAttribute('disabled')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  expect(posts().filter((c) => c.path === '/api/v1/providers/subscription/sign-out')).toHaveLength(
    1,
  );
  release();
  expect(await screen.findByRole('button', { name: 'Sign in with ChatGPT' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
  expect(posts().find((c) => c.path === '/api/v1/providers/subscription/sign-out')!.body).toEqual(
    {},
  );
});

test('a computer only for bot computers skips folders and bots and asks only for hosting', async () => {
  const { posts } = stubFetch(
    v1(() => ({ code: 'CODE-2', expires: Date.now() + 600_000, access: 'off', notice: 'n' })),
  );
  renderWorkspace(<AddComputer onDone={() => {}} />, workspaceValue(snapshot({ workers: [] })));
  fireEvent.click(screen.getByRole('checkbox', { name: /Let bots work on my things here/ }));
  expect((screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  fireEvent.click(screen.getByRole('checkbox', { name: /Give bots their own computers here/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  await screen.findByText(/sh -s -- CODE-2/);
  expect(posts()[0]!.body).toEqual({
    capabilities: ['computer:host'],
    botIds: ['*'],
    access: 'off',
  });
  expect(screen.queryByRole('listitem', { current: 'step' })?.textContent).toMatch(/Connect/);
});

test('an incomplete enrollment stays private until the person explicitly requests another code', async () => {
  let complete = false;
  const { posts } = stubFetch((path) =>
    path === '/api/v1/computers/enrollments'
      ? complete
        ? {
            code: 'PRIVATE-FIXTURE',
            expires: Date.now() + 600_000,
            access: 'ask',
            notice: 'Keep this code private.',
          }
        : { code: 'PRIVATE-FIXTURE', expires: Date.now() + 600_000 }
      : {},
  );
  renderWorkspace(<AddComputer onDone={() => {}} />, workspaceValue(snapshot({ workers: [] })));
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  fireEvent.click(screen.getByRole('button', { name: 'Get the command' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Couldn’t confirm the pairing code.');
  expect(screen.queryByText(/sh -s -- PRIVATE-FIXTURE/)).toBeNull();
  expect(posts().filter((call) => call.path.endsWith('/enrollments'))).toHaveLength(1);
  complete = true;
  fireEvent.click(screen.getByRole('button', { name: 'Get a new code' }));
  expect(await screen.findByText(/sh -s -- PRIVATE-FIXTURE/)).toBeTruthy();
  expect(posts().filter((call) => call.path.endsWith('/enrollments'))).toHaveLength(2);
});
