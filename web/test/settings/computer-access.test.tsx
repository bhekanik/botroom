import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { ComputersSection } from '@/settings/ComputersSection';
import { SafetySection } from '@/settings/SafetySection';
import { AddComputer } from '@/settings/AddComputer';
import { PolicyCardView } from '@/chat/cards/ApprovalCards';
import { resetDecisions } from '@/decision-cards';
import { renderWorkspace, snapshot, stubFetch, workspaceValue, v1 } from '../workspace/harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
vi.mock('@/forms/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/forms/ui')>()),
  QuietSelect: ({
    value,
    options,
    onChange,
    label,
    disabled,
  }: {
    value: string;
    options: { value: string; label: string }[];
    onChange: (v: string) => void;
    label: string;
    disabled?: boolean;
  }) => (
    <select
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));
const choose = (name: string, value: string) =>
  fireEvent.change(screen.getByRole('combobox', { name }), { target: { value } });
const current = (name: string) =>
  (screen.getByRole('combobox', { name }) as HTMLSelectElement).value;
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetDecisions();
});

const WORKER = {
  id: 'w1',
  name: 'Studio Mac',
  online: true,
  revoked: false,
  activeJobs: 0,
  seen: 1,
  access: 'ask',
  capabilities: [],
  botIds: ['*'],
  inventory: { platform: 'darwin', capabilities: ['exec:general'] },
};
const POLICY = {
  revision: 4,
  autoReview: true,
  catalog: {
    computer_run: { default: 'allow', fields: ['program', 'command', 'hostPath'] },
    file_write: { default: 'ask', fields: ['workspaceId', 'path', 'pathPrefix'] },
  },
  rules: [
    {
      id: 'ask-git',
      rule: { scope: 'global', action: 'computer_run', decision: 'ask', program: 'git' },
    },
  ],
  audit: [],
};
const CARD = (command: string, status = 'pending') => ({
  id: 'card-1',
  chatId: 'here',
  fingerprint: 'fp',
  revision: 4,
  status,
  deadline: Date.now() + 60_000,
  created: Date.now(),
  payload: {
    kind: 'job',
    jobId: 'job-1',
    input: { kind: 'shell', command, workspaceId: '~', workerId: 'w1', timeoutMs: 120000 },
    computer: { id: 'w1', name: 'Studio Mac', access: 'full' },
    review: {
      reason: 'Auto-review flagged it.',
      flagged: ['Sends a message or changes data in a messaging app: mxr send'],
    },
  },
});

test('raising a computer to Full access asks first and posts once only after confirming', async () => {
  const { posts } = stubFetch((path) =>
    path.endsWith('/access') ? { changed: true, before: 'ask', after: 'full' } : {},
  );
  renderWorkspace(<ComputersSection />, workspaceValue(snapshot({ workers: [WORKER] })));
  expect(current('Access for Studio Mac')).toBe('ask');
  choose('Access for Studio Mac', 'full');
  const dialog = await screen.findByRole('alertdialog');
  expect(dialog.textContent).toMatch(/Give bots full access to Studio Mac\?/);
  expect(posts()).toHaveLength(0);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Keep current access' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(posts()).toHaveLength(0);
  choose('Access for Studio Mac', 'full');
  const confirm = await screen.findByRole('button', { name: 'Give full access' });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  await waitFor(() =>
    expect(posts()).toEqual([
      expect.objectContaining({ path: '/api/v1/computers/w1/access', body: { access: 'full' } }),
    ]),
  );
});

test('turning auto-review off asks first', async () => {
  const { posts } = stubFetch(() => ({}));
  renderWorkspace(<SafetySection go={() => {}} />, workspaceValue(snapshot({ policy: POLICY })));
  fireEvent.click(screen.getByRole('switch', { name: 'Auto-review' }));
  expect(await screen.findByRole('alertdialog')).toBeTruthy();
  expect(posts().filter((c) => c.path.startsWith('/api/v1/policy'))).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
  await waitFor(() =>
    expect(posts().at(-1)).toEqual(
      expect.objectContaining({
        path: '/api/v1/policy/auto-review',
        body: { enabled: false, expectedRevision: 4 },
      }),
    ),
  );
});

test('the shell card shows the exact command as text, the computer and why, and decides once', async () => {
  const { posts } = stubFetch(() => ({}));
  let now = 1_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  const command = 'mxr send --to x@example.test <img src=x onerror="alert(1)">';
  const card = CARD(command);
  const view = renderWorkspace(
    <PolicyCardView card={snapshot({ policyCards: [card] }).policyCards[0]!} />,
    workspaceValue(snapshot({ policyCards: [card], workers: [WORKER] })),
  );
  expect(view.container.querySelector('img')).toBeNull();
  expect(view.container.querySelector('[data-shell-command]')!.textContent).toBe(command);
  expect(screen.getByRole('heading', { name: 'Run this on Studio Mac?' })).toBeTruthy();
  expect(screen.getByText(/Sends a message/)).toBeTruthy();
  const run = screen.getByRole('button', { name: 'Run once' });
  now += 2400;
  fireEvent.click(run);
  fireEvent.click(run);
  await waitFor(() =>
    expect(posts()).toEqual([
      expect.objectContaining({
        path: '/api/v1/policy-cards/card-1/decision',
        body: {
          fingerprint: 'fp',
          decision: 'allow',
          remember: false,
          dwellMs: 2400,
        },
      }),
    ]),
  );
});

test('Always allow this exact command shows only to the workspace owner when the card offers a rule, and remembers it (D-UI-263)', async () => {
  const { posts } = stubFetch(() => ({}));
  const command = "sh -c 'touch /tmp/botroom-marker'";
  const plain = CARD(command);
  const card = {
    ...plain,
    payload: {
      ...plain.payload,
      rememberRule: {
        scope: 'bot',
        botId: 'b1',
        action: 'computer_run',
        decision: 'allow',
        command,
      },
    },
  };
  const show = (shown: typeof plain, owner = true) =>
    renderWorkspace(
      <PolicyCardView card={snapshot({ policyCards: [shown] }).policyCards[0]!} />,
      workspaceValue(snapshot({ policyCards: [shown], workers: [WORKER], viewer: { owner } })),
    );
  const unoffered = show(plain);
  expect(screen.queryByRole('button', { name: /Always allow/ })).toBeNull();
  unoffered.unmount();
  const member = show(card, false);
  expect(screen.getByRole('button', { name: 'Run once' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Always allow/ })).toBeNull();
  member.unmount();
  show(card);
  fireEvent.click(
    screen.getByRole('button', { name: 'Always allow this exact command for Researcher' }),
  );
  await waitFor(() =>
    expect(posts()).toEqual([
      expect.objectContaining({
        path: '/api/v1/policy-cards/card-1/decision',
        body: { fingerprint: 'fp', decision: 'allow', remember: true, dwellMs: expect.any(Number) },
      }),
    ]),
  );
});

test('any account can add its own computer at Full access, after the same confirmation', async () => {
  const { posts } = stubFetch(
    v1(() => ({ code: 'CODE-3', expires: Date.now() + 600_000, access: 'full', notice: 'n' })),
  );
  renderWorkspace(
    <AddComputer onDone={() => {}} />,
    workspaceValue(snapshot({ workers: [], viewer: { owner: false } })),
  );
  choose('Access on this computer', 'full');
  fireEvent.click(await screen.findByRole('button', { name: 'Give full access' }));
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  fireEvent.click(screen.getByRole('button', { name: 'Get the command' }));
  await screen.findByText(/sh -s -- CODE-3/);
  expect(posts()[0]!.body).toEqual({ capabilities: [], botIds: ['*'], access: 'full' });
});

test('Settings host row discloses GET/HEAD and exact scope; removal uses current revision', async () => {
  const { posts } = stubFetch(() => ({}));
  const policy = {
    ...POLICY,
    rules: [
      {
        id: 'host-rule',
        rule: {
          scope: 'bot',
          botId: 'bot',
          action: 'computer_run',
          decision: 'allow',
          hosts: ['api.example.com'],
          methods: ['GET', 'HEAD'],
          account: 'owner',
        },
      },
    ],
  };
  renderWorkspace(<SafetySection go={() => {}} />, workspaceValue(snapshot({ policy })));
  expect(screen.getByText(/HTTPS GET\/HEAD · api.example.com · Researcher/)).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
  expect((await screen.findByRole('alertdialog')).textContent).toContain(
    'Future requests to these hosts will ask again after outside content.',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Remove rule' }));
  await waitFor(() =>
    expect(posts().filter((c) => c.path.startsWith('/api/v1/policy'))).toHaveLength(1),
  );
  expect(posts().filter((c) => c.path.startsWith('/api/v1/policy'))[0]).toMatchObject({
    path: '/api/v1/policy/rules/host-rule/revoke',
    body: { expectedRevision: 4 },
  });
});

test('the CLI install command is available without a paired computer', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText } } }));
  renderWorkspace(<ComputersSection />, workspaceValue(snapshot({ workers: [] })));
  fireEvent.click(screen.getByRole('button', { name: 'Copy CLI install command' }));
  await waitFor(() =>
    expect(writeText).toHaveBeenCalledWith(
      `curl -fsSL ${window.location.origin}/install/cli.sh | sh`,
    ),
  );
});
