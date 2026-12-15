import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { commandPath } from '../../workers/agent/command-path.ts';
import { parseInstallerOptions } from '../../workers/installer/install.ts';
import {
  buildConfig,
  isHostingOnly,
  missingNames,
  wantedFrom,
} from '../../workers/installer/plan.ts';
import { reportStep } from '../../workers/installer/progress.ts';
import {
  installService,
  serviceFile,
  serviceSuffixForHome,
} from '../../workers/installer/service.ts';
import type { ServiceInput, ServiceRun } from '../../workers/installer/service.ts';
import { validateConfig } from '../../workers/agent/config.ts';
import { boundary, measureBoundary } from '../../workers/agent/boundary-check.ts';
import type { WorkerAgent } from '../../workers/agent.ts';
import { fake } from '../support/fake.ts';

const plan = {
  access: 'ask',
  capabilities: [
    'workspace:notes',
    'tool:gh',
    'auth:gh',
    'tool:codex',
    'engine:codex',
    'auth:codex',
    'approval:native',
    'computer:host',
  ],
};

test('the plan reads the names the person chose in the browser', () => {
  assert.deepEqual(wantedFrom(plan), {
    folders: ['notes'],
    tools: ['gh'],
    engines: ['codex'],
    approvals: true,
    hosting: true,
  });
});

test('a config built from the answers passes the worker’s own validation', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'botroom-installer-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const answers = {
    name: 'Studio',
    folders: { notes: dir },
    scratch: dir,
    stateDir: join(dir, 'state'),
    binaries: { gh: process.execPath, codex: process.execPath },
  };
  const config = buildConfig('https://botroom.example', plan, answers);
  const valid = validateConfig(config);
  assert.equal(valid.generalExecution, true);
  assert.equal(valid.approvals, true);
  assert.deepEqual(Object.keys(valid.commands), ['gh']);
  assert.deepEqual(Object.keys(valid.engines), ['codex']);
  assert.deepEqual(valid.fileAccess, []);
  assert.deepEqual({ ...valid.workspaces }, { notes: realpathSync(dir) }, 'only the chosen folder');
  assert.equal(
    buildConfig('https://botroom.example', plan, {
      ...answers,
      binaries: { gh: process.execPath },
    }).approvals,
    false,
    'no engine was found, so nothing can ask for an approval',
  );
  assert.deepEqual(missingNames(plan, { ...answers, binaries: { gh: process.execPath } }), [
    'codex',
  ]);
});

test('with no folder chosen the worker gets an empty scratch folder, and Off grants no general execution', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'botroom-installer-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const config = validateConfig(
    buildConfig(
      'https://botroom.example',
      { access: 'off', capabilities: ['tool:gh'] },
      { name: 'Studio', folders: {}, scratch: dir, stateDir: join(dir, 'state'), binaries: {} },
    ),
  );
  assert.deepEqual(Object.keys(config.workspaces), ['scratch']);
  assert.equal(config.generalExecution, false);
  assert.equal(config.approvals, false);
});

const base = (platform: NodeJS.Platform, home: string): ServiceInput => ({
  platform,
  home,
  user: 'person',
  uid: 501,
  node: '/usr/local/bin/node',
  entry: '/home/person/.botroom/helper/workers/agent.mjs',
  config: '/home/person/.botroom/worker.json',
  log: '/home/person/.botroom/helper.log',
});

test('the service file is a user unit on Linux and a LaunchAgent on macOS, and neither holds the code', () => {
  const linux = serviceFile(base('linux', '/home/person'));
  assert.equal(linux.path, '/home/person/.config/systemd/user/botroom-helper.service');
  assert.match(
    linux.text,
    /ExecStart="\/usr\/local\/bin\/node" ".*agent.mjs" --config ".*worker.json"/,
  );
  assert.doesNotMatch(linux.text, /enroll/);
  const mac = serviceFile(base('darwin', '/Users/person'));
  assert.equal(mac.path, '/Users/person/Library/LaunchAgents/life.botroom.helper.plist');
  assert.match(mac.text, /<key>KeepAlive<\/key><true\/>/);
  assert.doesNotMatch(mac.text, /enroll/);
  const odd = { config: '/home/a "b" & <c>/worker.json' };
  assert.ok(
    serviceFile({ ...base('linux', '/home/person'), ...odd }).text.includes(
      '--config "/home/a \\"b\\" & <c>/worker.json"\n',
    ),
  );
  assert.deepEqual(
    [
      ...serviceFile({ ...base('darwin', '/Users/person'), ...odd }).text.matchAll(
        /^ {4}<string>(.*)<\/string>$/gm,
      ),
    ].map((found) => found[1]),
    [
      '/usr/local/bin/node',
      '/home/person/.botroom/helper/workers/agent.mjs',
      '--config',
      '/home/a "b" &amp; &lt;c&gt;/worker.json',
    ],
  );
});

test('the Linux service is enabled, then lingering is asked for, and each failure names the exact fix', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'botroom-service-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const calls: string[] = [];
  const run =
    (failing: string): ServiceRun =>
    async (binary, args) => {
      calls.push(`${binary} ${args.join(' ')}`);
      return { ok: !`${binary} ${args.join(' ')}`.startsWith(failing), output: '' };
    };
  const ok = await installService(base('linux', home), run('none'));
  assert.deepEqual(calls, [
    'systemctl --user daemon-reload',
    'systemctl --user enable --now botroom-helper.service',
    'loginctl enable-linger person',
  ]);
  assert.equal(ok.ok, true);
  assert.equal(
    readFileSync(join(home, '.config/systemd/user/botroom-helper.service'), 'utf8').includes(
      'Restart=always',
    ),
    true,
  );
  const noLinger = await installService(base('linux', home), run('loginctl'));
  assert.equal(noLinger.ok, false);
  assert.equal(noLinger.fix, 'Run: sudo loginctl enable-linger person');
  const noStart = await installService(base('linux', home), run('systemctl --user enable'));
  assert.equal(noStart.ok, false);
  assert.match(noStart.fix!, /systemctl --user enable --now botroom-helper.service/);
  calls.length = 0;
  const noReload = await installService(base('linux', home), run('systemctl --user daemon-reload'));
  assert.equal(noReload.ok, false);
  assert.deepEqual(calls, ['systemctl --user daemon-reload'], 'nothing starts from an unread unit');
});

test('the macOS agent is booted out first so a second run replaces the first', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'botroom-service-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const calls: string[] = [];
  const outcome = await installService(base('darwin', home), async (binary, args) => {
    calls.push(`${binary} ${args.join(' ')}`);
    return { ok: true, output: '' };
  });
  assert.equal(outcome.ok, true);
  assert.match(calls[0]!, /^launchctl bootout gui\/501\/life.botroom.helper$/);
  assert.match(calls[1]!, /^launchctl bootstrap gui\/501 .*life.botroom.helper.plist$/);
  const refused = await installService(base('darwin', home), async (_binary, args) => ({
    ok: args[0] !== 'bootstrap',
    output: '',
  }));
  assert.equal(refused.ok, false);
  assert.match(refused.fix!, /^Run: launchctl bootstrap gui\/501 /);
});

test('a refused setup update says the code is spent, not that Botroom failed', async () => {
  const refused = (status: number) => async () => ({
    ok: false,
    status,
    json: async () => ({}),
  });
  await assert.rejects(
    reportStep('https://botroom.example', 'code', { id: 'code', status: 'done' }, refused(400)),
    /already used or has expired/,
  );
  await assert.rejects(
    reportStep('https://botroom.example', 'code', { id: 'code', status: 'done' }, refused(500)),
    /HTTP 500/,
  );
});

test('the boundary check sees a direct connection from a child, claims open or blocked only on proof, and keeps the answer for an hour', async (t) => {
  const answer = await measureBoundary();
  assert.equal(answer.directSocket, 'open');
  assert.ok(answer.checkedAt > 0);
  const dir = mkdtempSync(join(tmpdir(), 'botroom-boundary-'));
  const child = join(dir, 'child'),
    node = process.execPath;
  t.after(() => {
    process.execPath = node;
    rmSync(dir, { recursive: true, force: true });
  });
  for (const [code, seen] of [
    [0, 'unknown'],
    [1, 'unknown'],
    [3, 'blocked'],
  ] as const) {
    writeFileSync(child, `#!/bin/sh\nexit ${code}\n`, { mode: 0o755 });
    process.execPath = child;
    const measured = await measureBoundary();
    process.execPath = node;
    assert.equal(measured.directSocket, seen, `a child that exits ${code} without connecting`);
  }
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const agent = fake<WorkerAgent>({});
  const first = await boundary(agent);
  assert.equal(agent.boundaryAnswer, first);
  t.mock.timers.tick(60 * 60_000 - 1);
  assert.equal(await boundary(agent), first, 'the kept answer is reused');
  t.mock.timers.tick(1);
  const renewed = await boundary(agent);
  assert.notEqual(renewed, first, 'an hour-old answer is measured again');
  const forced = await boundary(agent, true);
  assert.notEqual(forced, renewed);
  assert.equal(agent.boundaryPending, null);
});

test('non-default homes get distinct service names so a second helper never overwrites the primary unit', async (t) => {
  assert.equal(serviceSuffixForHome('/home/person/.botroom', '/home/person/.botroom'), undefined);
  const suffix = serviceSuffixForHome('/home/person/.botroom-work', '/home/person/.botroom');
  assert.ok(suffix && suffix.startsWith('work-'));
  const linux = serviceFile({ ...base('linux', '/home/person'), serviceSuffix: suffix });
  assert.equal(linux.path, `/home/person/.config/systemd/user/botroom-helper-${suffix}.service`);
  const mac = serviceFile({ ...base('darwin', '/Users/person'), serviceSuffix: 'host' });
  assert.equal(mac.path, '/Users/person/Library/LaunchAgents/life.botroom.helper.host.plist');
  assert.match(mac.text, /<key>Label<\/key><string>life\.botroom\.helper\.host<\/string>/);

  const home = mkdtempSync(join(tmpdir(), 'botroom-service-suffix-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const calls: string[] = [];
  const outcome = await installService(
    { ...base('linux', home), serviceSuffix: 'host' },
    async (binary, args) => {
      calls.push(`${binary} ${args.join(' ')}`);
      return { ok: true, output: '' };
    },
  );
  assert.equal(outcome.ok, true);
  assert.ok(calls.includes('systemctl --user enable --now botroom-helper-host.service'));
});

test('installer options accept non-interactive flags and prefilled env vars, and hosting-only is detected', () => {
  assert.equal(isHostingOnly({ access: 'off', capabilities: ['computer:host'] }), true);
  assert.equal(isHostingOnly({ access: 'ask', capabilities: ['computer:host'] }), false);
  assert.equal(
    isHostingOnly({ access: 'off', capabilities: ['computer:host', 'workspace:projects'] }),
    false,
  );
  const parsed = parseInstallerOptions(
    [
      '--server',
      'https://botroom.example',
      '--code',
      'abc123',
      '--home',
      '/tmp/botroom-test',
      '--folder',
      'notes=/tmp/notes',
    ],
    {
      BOTROOM_NONINTERACTIVE: '1',
      BOTROOM_COMPUTER_NAME: 'My Mac',
      BOTROOM_FOLDERS: '{"projects":"/tmp/projects"}',
    },
  );
  assert.equal(parsed.nonInteractive, true);
  assert.equal(parsed.name, 'My Mac');
  assert.deepEqual(parsed.folders, { projects: '/tmp/projects', notes: '/tmp/notes' });
});

test('commandPath skips nologin/false shells and reportStep closes its connection', async () => {
  assert.equal(await commandPath('/usr/sbin/nologin', 'gh'), null);
  assert.equal(await commandPath('/bin/false', 'gh'), null);
  let sentHeaders: Record<string, string> = {};
  await reportStep(
    'https://botroom.example',
    'code',
    { id: 'checks', status: 'done' },
    async (_u, init) => {
      sentHeaders = init.headers;
      return { ok: true, status: 200, json: async () => ({ access: 'off', capabilities: [] }) };
    },
  );
  assert.equal(sentHeaders.Connection, 'close');
});
