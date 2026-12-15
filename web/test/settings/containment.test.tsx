import { ComputersSection } from '@/settings/ComputersSection';
import { CONTAINED } from '@/settings/containment';
import { renderWorkspace, snapshot, stubFetch, workspaceValue } from '../workspace/harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const host = (offered: string[], containment?: Record<string, unknown>) => ({
  id: 'h1',
  name: 'BuildHost bot computers',
  online: true,
  revoked: false,
  activeJobs: 0,
  seen: 1,
  access: 'ask',
  capabilities: ['computer:host'],
  botIds: ['*'],
  inventory: { platform: 'linux', capabilities: offered, ...(containment ? { containment } : {}) },
});
const boundary = (worker: ReturnType<typeof host>) => {
  stubFetch(() => ({}));
  const { container, unmount } = renderWorkspace(
    <ComputersSection />,
    workspaceValue(snapshot({ workers: [worker] })),
  );
  const line = container.querySelector('[data-bot-computer-boundary]')?.textContent ?? '';
  unmount();
  return line;
};

test('only a host that proved its guard reads as contained; a failed, unknown or missing check never does', () => {
  expect(
    boundary(
      host(['computer:host', 'egress:proxy'], {
        contained: true,
        form: 'guard',
        proxy: true,
        checkedAt: 1,
      }),
    ),
  ).toContain(CONTAINED);
  expect(
    boundary(host([], { contained: false, reason: 'guard_open', proxy: true, checkedAt: 1 })),
  ).toMatch(/^Not contained\./);
  expect(boundary(host([], { contained: false, reason: 'something_new', checkedAt: 1 }))).toMatch(
    /^Not contained\./,
  );
  const old = boundary(host(['computer:host', 'egress:proxy']));
  expect(old).not.toBe('');
  expect(old).not.toContain(CONTAINED);
});
