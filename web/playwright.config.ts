import { defineConfig, devices } from '@playwright/test';
import { neededFixtures, portKey } from './e2e/needed-fixtures';
import { BLOCK_SIZE, port } from './e2e/ports';

const PORT = port('MAIN');
export const LIVE_PORT = port('LIVE');
export const LIVE_CONTROL_PORT = port('LIVE_CONTROL');
export const TRUST_PORT = port('TRUST');
export const TRUST_PORTS: Record<string, number> = {
  'desktop-dark': TRUST_PORT,
  'phone-dark': port('TRUST_3'),
};
export const DELETEBOT_PORT = port('DELETEBOT');
export const SCHEDULES_PORT = port('SCHEDULES');
export const VAULT_PORT = port('VAULT');
export const VAULT_CONTROL_PORT = port('VAULT_CONTROL');
export const RETRY_PORT = port('RETRY');
export const HOUSEHOLD_PORT = port('HOUSEHOLD');
export const PUSH_PORT = port('PUSH');
export const PUSH_CONTROL_PORT = port('PUSH_CONTROL');
export const VOICE_PORT = port('VOICE');
export const WEBSEARCH_PORT = port('WEBSEARCH');
export const MANAGEDGMAIL_PORT = port('MANAGEDGMAIL');
export const ABOUTYOU_PORT = port('ABOUTYOU');
export const DREAMPROPOSALS_PORT = port('DREAMPROPOSALS');
export const HTMLCARDS_PORT = port('HTMLCARDS');
export const UNATTENDED_PORT = port('UNATTENDED');
export const STANDING_PORT = port('STANDING');
export const RUNG1_PORTS: Record<string, number> = {
  'desktop-dark': port('RUNG1'),
  'phone-dark': port('RUNG1_2'),
};
export const RUNG1_CONTROL_PORTS: Record<string, number> = {
  'desktop-dark': port('RUNG1_CONTROL'),
  'phone-dark': port('RUNG1_CONTROL_2'),
};
export const TAKEOVER_PORT = port('TAKEOVER');
export const TAKEOVER_HOLD_PORTS: Record<string, number> = {
  'desktop-dark': port('TAKEOVER_2'),
  'phone-dark': port('TAKEOVER_3'),
};
export const PAGES_PORT = port('PAGES');
export const REALAUTH_PORT = port('REALAUTH');
export const PASSKEY_REGISTRATION_PORT = port('PASSKEY_REGISTRATION');
export { BLOCK_SIZE };
console.log(
  process.env.E2E_PORT_BASE
    ? `e2e ports: base ${process.env.E2E_PORT_BASE}, block of ${BLOCK_SIZE} (${process.env.E2E_PORT_BASE}-${Number(process.env.E2E_PORT_BASE) + BLOCK_SIZE - 1})`
    : `e2e ports: legacy defaults (set E2E_PORT_BASE to use a block of ${BLOCK_SIZE})`,
);
const chrome = { channel: process.env.E2E_CHANNEL || 'chrome' };

const fixture = (
  name: string,
  fixturePort: number,
  env: Record<string, string> = {},
  key = portKey(name),
) => ({
  name,
  key,
  port: fixturePort,
  env: { FIXTURE_SLOW_MS: '590000', ...env },
});
const projectFlags = process.argv.join(' ').match(/--project[= ]\S+/g) ?? [];
const onlyProject = projectFlags.length === 1 ? projectFlags[0]!.slice('--project='.length) : null;
const perProject = (
  name: string,
  ports: Record<string, number>,
  env: Record<string, string>,
  controls: Record<string, number> = {},
) =>
  Object.entries(ports)
    .filter(([project]) => !onlyProject || project === onlyProject)
    .map(([project, projectPort]) => {
      const index = Object.keys(ports).indexOf(project);
      const control = controls[project];
      return fixture(
        index ? `${name}${index + 1}` : name,
        projectPort,
        { ...env, ...(control && { FIXTURE_CONTROL_PORT: String(control) }) },
        portKey(name),
      );
    });
const ALL_FIXTURES = [
  fixture('main', PORT),
  ...perProject('rung1', RUNG1_PORTS, { FIXTURE_HOLDS: '1' }, RUNG1_CONTROL_PORTS),
  fixture('deletebot', DELETEBOT_PORT),
  fixture('schedules', SCHEDULES_PORT),
  fixture('live', LIVE_PORT, { FIXTURE_CONTROL_PORT: String(LIVE_CONTROL_PORT) }),
  ...perProject('trust', TRUST_PORTS, { FIXTURE_ACCESS: '1', FIXTURE_TRUST: '1' }),
  fixture('vault', VAULT_PORT, {
    FIXTURE_VAULT: '1',
    FIXTURE_CONTROL_PORT: String(VAULT_CONTROL_PORT),
  }),
  fixture('retry', RETRY_PORT, { FIXTURE_RETRY: '1' }),
  fixture('household', HOUSEHOLD_PORT, { FIXTURE_HOUSEHOLD: '1' }),
  fixture('push', PUSH_PORT, {
    FIXTURE_PUSH: '1',
    FIXTURE_CONTROL_PORT: String(PUSH_CONTROL_PORT),
    FIXTURE_THINK_MS: '0',
    FIXTURE_WORK_MS: '0',
  }),
  fixture('voice', VOICE_PORT, { FIXTURE_VOICE: '1' }),
  fixture('websearch', WEBSEARCH_PORT, { FIXTURE_WEBSEARCH: '1' }),
  fixture('managedgmail', MANAGEDGMAIL_PORT, { FIXTURE_MANAGED_GMAIL: '1' }),
  fixture('standing', STANDING_PORT, { FIXTURE_MANAGED_GMAIL: '1', FIXTURE_GMAIL_MODIFY: '1' }),
  fixture('aboutyou', ABOUTYOU_PORT, { FIXTURE_ABOUTYOU: '1', FIXTURE_HOUSEHOLD: '1' }),
  fixture('dreamproposals', DREAMPROPOSALS_PORT, { FIXTURE_ABOUTYOU: '1', FIXTURE_HOUSEHOLD: '1' }),
  fixture('htmlcards', HTMLCARDS_PORT, { FIXTURE_HTMLCARDS: '1' }),
  fixture('unattended', UNATTENDED_PORT, { FIXTURE_UNATTENDED: '1' }),
  fixture('pages', PAGES_PORT, { FIXTURE_PAGES: '1', FIXTURE_HOUSEHOLD: '1' }),
  fixture('takeover', TAKEOVER_PORT, { FIXTURE_BOTCOMPUTERS: '1' }),
  fixture('realauth', REALAUTH_PORT, { FIXTURE_REALAUTH: '1' }),
  fixture('passkey-registration', PASSKEY_REGISTRATION_PORT, {
    FIXTURE_REALAUTH: '1',
    FIXTURE_REALAUTH_HOST: 'localhost',
  }),
  ...perProject('takeover-hold', TAKEOVER_HOLD_PORTS, { FIXTURE_BOTCOMPUTERS: '1' }),
];
const needed = process.env.E2E_FIXTURES
  ? null
  : neededFixtures(
      process.argv.slice(2),
      ALL_FIXTURES.map(({ key }) => key),
      `${import.meta.dirname}/e2e`,
    );
const FIXTURES = ALL_FIXTURES.filter(({ name, key }) =>
  process.env.E2E_FIXTURES
    ? process.env.E2E_FIXTURES.split(',').includes(name)
    : !needed || needed.has(key),
);
if (needed) console.log(`e2e fixtures: ${FIXTURES.map(({ name }) => name).join(', ')}`);
const READY_PORT = port('FIXTURES_READY');

export default defineConfig({
  testDir: 'e2e',
  testMatch: /.*\.spec\.ts/,
  timeout: 20_000,
  expect: { timeout: 5_000 },
  workers: Number(process.env.E2E_WORKERS || 4),
  fullyParallel: false,
  reporter: [['list']],
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: 'retain-on-failure', ...chrome },
  webServer: {
    name: 'fixtures',
    command: 'node e2e/start-fixtures.mjs',
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
    env: { FIXTURES: JSON.stringify(FIXTURES), READY_PORT: String(READY_PORT) },
    url: `http://127.0.0.1:${READY_PORT}/`,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: 'ignore',
  },
  projects: [
    {
      name: 'desktop-dark',
      use: {
        ...devices['Desktop Chrome'],
        ...chrome,
        viewport: { width: 1440, height: 900 },
        colorScheme: 'dark',
      },
    },
    {
      name: 'phone-dark',
      grep: /@phone/,
      use: {
        ...chrome,
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
        colorScheme: 'dark',
      },
    },
  ],
});
