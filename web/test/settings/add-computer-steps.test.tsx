import { fireEvent, screen, waitFor } from '@testing-library/react';
import { AddComputer } from '@/settings/AddComputer';
import { SafetyComputers } from '@/settings/SafetyComputers';
import { renderWorkspace, snapshot, stubFetch, v1, workspaceValue } from '../workspace/harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => {
  Reflect.deleteProperty(navigator, 'clipboard');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const SERVER = 'https://botroom.example';
const studio = {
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
const steps = (...entries: [string, string, string?, string?][]) =>
  entries.map(([id, status, detail, fix]) => ({
    id,
    status,
    ...(detail ? { detail } : {}),
    ...(fix ? { fix } : {}),
  }));

function openCommand() {
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  fireEvent.click(screen.getByRole('button', { name: 'Get the command' }));
}

test('the command is one install line from the person’s own Botroom, and each step shows as the computer reports it', async () => {
  stubFetch(
    v1((path) =>
      path === '/api/v1/computers/enrollments'
        ? {
            id: 'e1',
            code: 'CODE-9',
            expires: Date.now() + 600_000,
            access: 'ask',
            notice: 'n',
            server: SERVER,
          }
        : {
            id: 'e1',
            expires: Date.now() + 600_000,
            workerId: null,
            steps: steps(
              ['code', 'done'],
              ['helper', 'failed', 'Node.js is older than 24.', 'Run: nvm install 24'],
            ),
          },
    ),
  );
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  renderWorkspace(<AddComputer onDone={() => {}} />, workspaceValue(snapshot({ workers: [] })));
  openCommand();
  const line = `curl -fsSL ${SERVER}/install/computer.sh | sh -s -- CODE-9`;
  fireEvent.click(await screen.findByRole('button', { name: 'Copy command' }));
  expect(screen.getByLabelText('Command to run').textContent).toBe(line);
  fireEvent.click(await screen.findByRole('button', { name: 'Copy fix' }));
  expect(writeText.mock.calls).toEqual([[line], ['nvm install 24']]);
  await screen.findAllByRole('button', { name: 'Copied' });
  expect(screen.queryByText(/--config|worker\.json/)).toBeNull();
  expect(await screen.findByText('Node.js is older than 24.')).toBeTruthy();
  expect(screen.getByText('Run: nvm install 24')).toBeTruthy();
  expect(screen.getByText('Code accepted')).toBeTruthy();
  expect(screen.queryByText(/Waiting for the computer/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'What does this do?' }));
  expect(screen.getByRole('link', { name: 'Read the script' }).getAttribute('href')).toBe(
    `${SERVER}/install/computer.sh`,
  );
});

test('when the computer is online the flow ends in Try it, and Try it states the boundary with when it was verified', async () => {
  const checkedAt = Date.now();
  const { posts } = stubFetch(
    v1((path) => {
      if (path === '/api/v1/computers/enrollments')
        return {
          id: 'e1',
          code: 'CODE-9',
          expires: Date.now() + 600_000,
          access: 'ask',
          notice: 'n',
        };
      if (path === '/api/v1/computers/w1/boundary-check')
        return { directSocket: 'open', checkedAt };
      if (path === '/api/v1/trust/computers')
        return {
          computers: [
            {
              id: 'w1',
              name: 'Studio',
              online: true,
              boundaries: ['approval-only'],
              verifiedAt: checkedAt,
            },
          ],
        };
      return {
        id: 'e1',
        expires: Date.now() + 600_000,
        workerId: 'w1',
        steps: steps(
          ['code', 'done'],
          ['helper', 'done'],
          ['checks', 'done'],
          ['connect', 'done'],
          ['service', 'done'],
        ),
      };
    }),
  );
  const at = (online: boolean) => workspaceValue(snapshot({ workers: [{ ...studio, online }] }));
  const view = renderWorkspace(<AddComputer onDone={() => {}} />, at(false));
  openCommand();
  await screen.findByText('Connected');
  const ticked = (label: string) => !!screen.getByText(label).parentElement!.querySelector('svg');
  await waitFor(() => expect(ticked('Code accepted')).toBe(true));
  expect(ticked('Connected')).toBe(false);
  expect(screen.queryByText('Studio is ready')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Try it' })).toBeNull();
  view.rerenderWith(at(true), <AddComputer onDone={() => {}} />);
  expect(await screen.findByText('Studio is ready')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Try it' }));
  expect(await screen.findByText('Verified just now.')).toBeTruthy();
  expect(screen.getByText(/This computer has no hard egress boundary/)).toBeTruthy();
  expect(screen.getByText(/A command here opened a direct connection/)).toBeTruthy();
  expect(posts().some((call) => call.path === '/api/v1/computers/w1/boundary-check')).toBe(true);
});

test('Safety states each computer’s boundary with its verified time, or says it was never verified', () => {
  stubFetch(() => ({}));
  const view = (verifiedAt: number | null | undefined) =>
    renderWorkspace(
      <SafetyComputers
        go={() => {}}
        boundaries={{
          computers: [
            { id: 'w1', name: 'Studio', online: true, boundaries: ['approval-only'], verifiedAt },
          ],
        }}
      />,
      workspaceValue(snapshot({ workers: [studio] })),
    );
  const now = Date.now();
  for (const [verifiedAt, words] of [
    [now - 10_000, 'Verified just now.'],
    [now - 5 * 60_000, 'Verified 5 min ago.'],
    [now - 3 * 3_600_000, 'Verified 3 h ago.'],
    [now - 2 * 86_400_000, 'Verified 2 d ago.'],
    [null, 'Not verified yet.'],
    [undefined, 'Not verified yet.'],
  ] as const) {
    const shown = view(verifiedAt);
    expect(shown.container.textContent).toContain(
      `This computer has no hard egress boundary. Your approval is the boundary. ${words}`,
    );
    shown.unmount();
  }
});
