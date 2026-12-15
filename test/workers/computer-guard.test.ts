import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'node:net';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Execution } from '../../server/execution/execution.ts';
import {
  ComputerHost,
  ISOLATED_NETWORK,
  readGuardUnits,
  validateComputerHost,
} from '../../workers/computer-host.mjs';
import {
  assertGuard,
  control,
  describeContainment,
  privateAddresses,
} from '../../workers/computer-guard.ts';
import { WorkerAgent } from '../../workers/agent.mjs';
import { createFakePodman, createFakeSystemdRun, FRESH_GUARD } from '../support/fake-podman.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { WorkerAgentOptions } from '../../workers/agent.mjs';
import type { WorkerMessage } from '../../server/execution/index.ts';

type FakePodman = ReturnType<typeof createFakePodman>;
type Units = Awaited<ReturnType<typeof readGuardUnits>>;
type Refused = Extract<Awaited<ReturnType<typeof assertGuard>>, { contained: false }>;
type Proven = Extract<Awaited<ReturnType<typeof assertGuard>>, { contained: true }>;

const TARGETS = ['127.0.0.1'];

function host(
  t: TestContext,
  {
    fake = createFakePodman(),
    config = {},
  }: { fake?: FakePodman; config?: Record<string, unknown> } = {},
) {
  const computers = new ComputerHost(
    validateComputerHost({ enabled: true, podman: fake.path, ...config })!,
    { stateDir: mkdtempSync(join(tmpdir(), 'botroom-guard-')) },
  );
  t.after(() => computers.close());
  return { computers, fake };
}

function agent(
  t: TestContext,
  {
    fake = createFakePodman(),
    guard,
    config = {},
  }: {
    fake?: FakePodman;
    guard?: WorkerAgentOptions['guard'];
    config?: Record<string, unknown>;
  } = {},
) {
  const root = mkdtempSync(join(tmpdir(), 'botroom-guard-agent-'));
  const workspace = join(root, 'scratch');
  mkdirSync(workspace);
  const lines: { log: string[]; error: string[] } = { log: [], error: [] };
  const worker = new WorkerAgent(
    {
      coordinatorUrl: 'http://127.0.0.1:9',
      name: 'BuildHost bot computers',
      stateDir: join(root, 'state'),
      workspaces: { scratch: workspace },
      computerHost: { enabled: true, podman: fake.path, ...config },
    },
    {
      send: () => {},
      guard: guard ?? ((computers) => assertGuard(computers, { targets: TARGETS })),
      log: {
        log: (line: string) => lines.log.push(line),
        error: (line: string) => lines.error.push(line),
      },
    },
  );
  worker.installedBinary = async () => false;
  t.after(() => worker.close());
  return { worker, fake, lines };
}

test('a guarded host proves it: the probe runs like a bot computer, on its own guest address, and reaches nothing', async (t) => {
  const { computers, fake } = host(t);
  const answer = await assertGuard(computers, { targets: TARGETS });
  assert.equal(answer.contained, true);
  assert.equal(answer.form, 'guard');
  assert.deepEqual(answer.paths, ['isolated']);
  assert.deepEqual(answer.targets, TARGETS);
  const [probe] = fake.state().probes!;
  assert.ok(probe!.includes(`--network=${ISOLATED_NETWORK},-a,198.18.0.2,-n,24,-g,198.18.0.1`));
  for (const flag of [
    '--rm',
    '--pull=never',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    '--entrypoint=curl',
    'localhost/botroom-computer:latest',
  ])
    assert.ok(probe!.includes(flag), flag);
  assert.equal(probe!.filter((arg) => arg.startsWith('http://127.0.0.1:')).length, 1);
  assert.equal(
    Object.keys(fake.state().containers).length,
    0,
    'the probe leaves no container behind',
  );
});

test('BuildHost regression: hosting under an account the guard does not match fails the assertion loudly and the host stops offering computer:host', async (t) => {
  const fake = createFakePodman({ guard: 'open' });
  const { worker, lines } = agent(t, { fake });
  const inventory = await worker.inventory();
  assert.equal(inventory.capabilities.includes('computer:host'), false);
  assert.equal(inventory.capabilities.includes('egress:proxy'), false);
  assert.deepEqual(
    { ...inventory.containment, checkedAt: 0 },
    { contained: false, reason: 'guard_open', proxy: false, checkedAt: 0 },
  );
  assert.equal(lines.log.length, 0);
  assert.equal(lines.error.length, 1);
  assert.match(
    lines.error[0]!,
    /^BuildHost bot computers: not contained \(guard_open\): a probe on isolated reached 127\.0\.0\.1\. Not offering computer:host\.$/,
  );
  assert.equal(Object.keys(fake.state().containers).length, 0);
});

test("BuildHost and LinuxBox regression: a Linux host launches the probe in a scope under the account's user.slice, where the guard drops it", async (t) => {
  const linux = (platform: NodeJS.Platform, systemdRun?: string) => {
    const fake = createFakePodman({ guard: 'user-slice', cgroupManager: 'systemd' });
    const computers = new ComputerHost(
      validateComputerHost({ enabled: true, podman: fake.path })!,
      {
        stateDir: mkdtempSync(join(tmpdir(), 'botroom-guard-')),
        platform,
        systemdRun,
        guardUnits: FRESH_GUARD,
      },
    );
    t.after(() => computers.close());
    return computers;
  };
  const scope = createFakeSystemdRun();
  const fixed = linux('linux', scope.path);
  assert.equal(await fixed.probe(), true);
  const answer = await assertGuard(fixed, { targets: TARGETS });
  assert.equal(answer.contained, true);
  const [launch] = scope.calls();
  assert.deepEqual(launch!.slice(0, 5), [
    '--user',
    '--scope',
    '--quiet',
    '--collect',
    '--slice=user.slice',
  ]);
  assert.match(launch![5]!, /^--unit=botroom-podman-[0-9a-f-]{36}$/);
  assert.deepEqual(launch!.slice(6, 9), ['--', fixed.config.podman, 'run']);
  const before = linux('darwin');
  assert.equal(await before.probe(), true);
  assert.equal(((await assertGuard(before, { targets: TARGETS })) as Refused).reason, 'guard_open');
});

test('a systemd host that cannot make a scope does not host', async (t) => {
  const fake = createFakePodman({ cgroupManager: 'systemd' });
  const computers = new ComputerHost(validateComputerHost({ enabled: true, podman: fake.path })!, {
    stateDir: mkdtempSync(join(tmpdir(), 'botroom-guard-')),
    platform: 'linux',
    systemdRun: join(fake.directory, 'no-systemd-run'),
  });
  t.after(() => computers.close());
  assert.equal(await computers.probe(), false);
  await assert.rejects(computers.run(['run', '--rm', 'localhost/botroom-computer:latest']), {
    code: 'scope_unavailable',
  });
  assert.equal(
    fake.calls().some((argv) => argv[0] === 'run'),
    false,
    'nothing starts outside the guard',
  );
});

test("a guard loaded before the account's user.slice last started refuses every launch until it reloads", async (t) => {
  const fake = createFakePodman({ guard: 'user-slice', cgroupManager: 'systemd' });
  const scope = createFakeSystemdRun();
  let units: Units | (() => Promise<Units>) = {
    guard: { state: 'active', since: 2_000 },
    slice: { state: 'active', since: 1_000 },
  };
  const computers = new ComputerHost(validateComputerHost({ enabled: true, podman: fake.path })!, {
    stateDir: mkdtempSync(join(tmpdir(), 'botroom-guard-')),
    platform: 'linux',
    systemdRun: scope.path,
    guardUnits: async () => units as Units,
  });
  t.after(() => computers.close());
  const launches = () => fake.calls().filter((argv) => argv[0] === 'run').length;
  assert.equal((await assertGuard(computers, { targets: TARGETS })).contained, true);

  units = { guard: { state: 'active', since: 2_000 }, slice: { state: 'active', since: 5_000 } };
  const before = launches();
  await assert.rejects(computers.run(['run', '--rm', 'localhost/botroom-computer:latest']), {
    code: 'guard_stale',
    definitive: true,
  });
  const stale = await assertGuard(computers, { targets: TARGETS });
  assert.deepEqual(
    { ...stale, checkedAt: 0 },
    { contained: false, reason: 'guard_stale', path: 'isolated', checkedAt: 0 },
  );
  assert.equal(launches(), before, 'nothing starts outside the guard');
  assert.match(
    describeContainment('BuildHost bot computers', stale),
    /^BuildHost bot computers: not contained \(guard_stale\): the guard has not reloaded since this account's user manager last started, so its rule names a cgroup that is gone\. Not offering computer:host\.$/,
  );
  assert.equal((await computers.run(['ps', '-a'])).code, 0);

  units = { guard: { state: 'inactive', since: 0 }, slice: { state: 'active', since: 5_000 } };
  await assert.rejects(computers.run(['start', 'x']), { code: 'guard_stale' });
  units = { guard: { state: 'active', since: 2_000 }, slice: { state: 'inactive', since: 0 } };
  await assert.rejects(
    computers.run(['start', 'x']),
    { code: 'guard_stale' },
    'a launch would make a new user.slice the rule does not name',
  );
  units = async () => {
    throw new Error('no system bus');
  };
  const unreadable = new ComputerHost(validateComputerHost({ enabled: true, podman: fake.path })!, {
    stateDir: mkdtempSync(join(tmpdir(), 'botroom-guard-')),
    platform: 'linux',
    systemdRun: scope.path,
    guardUnits: () => (units as () => Promise<Units>)(),
  });
  t.after(() => unreadable.close());
  await assert.rejects(
    unreadable.run(['restart', 'x']),
    { code: 'guard_stale' },
    'a state it cannot read is a refusal',
  );

  units = { guard: { state: 'active', since: 6_000 }, slice: { state: 'active', since: 5_000 } };
  assert.equal((await assertGuard(computers, { targets: TARGETS })).contained, true);
  assert.equal(launches(), before + 1);
});

test("the guard state comes from the system manager for its unit and the account's own manager for user.slice", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'botroom-fake-systemctl-'));
  const log = join(dir, 'argv.log');
  const systemctl = join(dir, 'systemctl');
  writeFileSync(
    systemctl,
    `#!/bin/sh
echo "$*" >> ${log}
case "$*" in
  "show botroom-computers-firewall.service -p ActiveState -p ActiveEnterTimestampMonotonic") printf 'ActiveState=active\\nActiveEnterTimestampMonotonic=21526601772\\n' ;;
  "--user show user.slice -p ActiveState -p ActiveEnterTimestampMonotonic") printf 'ActiveEnterTimestampMonotonic=30571621171\\nActiveState=active\\n' ;;
  *) exit 1 ;;
esac
`,
  );
  chmodSync(systemctl, 0o755);
  assert.deepEqual(await readGuardUnits(systemctl, process.env), {
    guard: { state: 'active', since: 21526601772 },
    slice: { state: 'active', since: 30571621171 },
  });
  assert.deepEqual(readFileSync(log, 'utf8').split('\n').filter(Boolean).sort(), [
    '--user show user.slice -p ActiveState -p ActiveEnterTimestampMonotonic',
    'show botroom-computers-firewall.service -p ActiveState -p ActiveEnterTimestampMonotonic',
  ]);
  await assert.rejects(readGuardUnits(join(dir, 'missing'), process.env));
});

test('with the egress proxy on, the proxy network is probed too, and a guard that misses it refuses the host', async (t) => {
  const fake = createFakePodman({ guardOpenOn: 'podman' });
  const { computers } = host(t, { fake, config: { egress: { enabled: true } } });
  const answer = (await assertGuard(computers, { targets: TARGETS })) as Refused;
  assert.equal(answer.contained, false);
  assert.equal(answer.reason, 'guard_open');
  assert.equal(answer.path, 'proxy');
  const probes = fake.state().probes!;
  assert.equal(probes.length, 2);
  assert.ok(probes[1]!.includes('--network=podman'));
  fake.update((state) => {
    delete state.guardOpenOn;
    state.probes = [];
  });
  const contained = (await assertGuard(computers, { targets: TARGETS })) as Proven;
  assert.deepEqual(contained.paths, ['isolated', 'proxy']);
});

test('a host that cannot tell its guard from a firewall, or whose probe never ran, does not host', async (t) => {
  const { computers, fake } = host(t);
  assert.equal(
    ((await assertGuard(computers, { targets: [] })) as Refused).reason,
    'guard_unprovable',
  );
  assert.equal(
    (
      (await assertGuard(computers, {
        targets: ['192.0.2.1'],
        dial: async () => 'timeout',
        pauseMs: 0,
      })) as Refused
    ).reason,
    'guard_unprovable',
  );
  assert.equal(
    (
      (await assertGuard(computers, {
        targets: TARGETS,
        dial: async () => 'answered',
        pauseMs: 0,
      })) as Refused
    ).reason,
    'guard_unprovable',
    'an answer that never reached this worker’s own listener proves nothing',
  );
  assert.equal(
    fake.state().probes,
    undefined,
    'no probe runs without a target the worker itself reaches',
  );
  fake.update((state) => {
    state.guard = 'broken';
  });
  assert.deepEqual(
    { ...(await assertGuard(computers, { targets: TARGETS })), checkedAt: 0 },
    { contained: false, reason: 'guard_probe_failed', path: 'isolated', checkedAt: 0 },
  );
});

test('a self-check that fails once is tried again, so one slow moment does not take the host offline', async (t) => {
  const { computers, fake } = host(t);
  const calls: string[] = [];
  const dial = async (address: string, port: number, nonce: string) => {
    calls.push(address);
    if (calls.length === 1) return 'timeout';
    await fetch(`http://${address}:${port}/${nonce}`);
    return 'answered';
  };
  const answer = await assertGuard(computers, { targets: TARGETS, dial, pauseMs: 0 });
  assert.equal(answer.contained, true);
  assert.equal(calls.length, 2);
  assert.equal(fake.state().probes!.length, 1, 'the probe still decides');
});

test('a self-check answered after the old two-second limit still counts', async (t) => {
  const server = createServer((socket) => {
    socket.on('error', () => {});
    setTimeout(() => socket.end('late'), 2500);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  assert.equal(
    await control('127.0.0.1', (server.address() as AddressInfo).port, 'a'.repeat(32)),
    'answered',
  );
});

test('a guard check that throws is a refusal, is tried again after a minute, and a host that then proves its guard is offered', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  let calls = 0;
  const { worker, lines } = agent(t, {
    guard: async () => {
      calls++;
      if (calls === 1) throw new Error('podman went away');
      return { contained: true, form: 'guard', checkedAt: Date.now() };
    },
  });
  const inventory = await worker.inventory();
  assert.equal(inventory.capabilities.includes('computer:host'), false);
  assert.equal((inventory.containment as { reason: string }).reason, 'guard_probe_failed');
  assert.match(lines.error[0]!, /not contained \(guard_probe_failed\)/);
  t.mock.timers.tick(59_999);
  await worker.inventory();
  assert.equal(calls, 1);
  t.mock.timers.tick(1);
  await worker.inventory();
  assert.equal(calls, 2);
  assert.ok((await worker.inventory()).capabilities.includes('computer:host'));
});

test('only private IPv4 addresses that are not loopback are targets', () => {
  const found = privateAddresses({
    lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
    en0: [
      { family: 'IPv4', address: '192.168.1.51', internal: false },
      { family: 'IPv6', address: 'fd57::1', internal: false },
    ],
    utun4: [{ family: 'IPv4', address: '100.64.0.30', internal: false }],
    eth0: [
      { family: 4, address: '203.0.113.7', internal: false },
      { family: 4, address: '10.0.0.5', internal: false },
    ],
  });
  assert.deepEqual(found, ['192.168.1.51', '100.64.0.30', '10.0.0.5']);
});

test('a public-IP VPS with no private interfaces proves its guard via loopback gateway probes', async (t) => {
  const publicOnly = {
    lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
    eth0: [{ family: 'IPv4', address: '203.0.113.10', internal: false }],
  };
  const { computers, fake } = host(t, { config: { egress: { enabled: true } } });
  const answer = (await assertGuard(computers, { interfaces: publicOnly })) as Proven;
  assert.equal(answer.contained, true);
  assert.equal(answer.form, 'guard');
  assert.deepEqual(answer.paths, ['isolated', 'proxy']);
  assert.deepEqual(answer.targets, ['127.0.0.1']);
  const probes = fake.state().probes!;
  assert.equal(probes.length, 2);
  assert.ok(probes[0]!.some((arg) => arg.startsWith('http://198.18.0.1:')));
  assert.ok(probes[1]!.some((arg) => arg.startsWith('http://169.254.1.2:')));
});

test('the coordinator keeps only a typed containment answer from a worker', (t) => {
  const db = new DatabaseSync(':memory:');
  const execution = new Execution(db);
  t.after(() => {
    execution.close();
    db.close();
  });
  const { code } = execution.createEnrollment({ capabilities: ['computer:host'], botIds: ['*'] });
  const { workerId } = execution.enroll({ code, name: 'host' });
  const inventoryOf = (containment: unknown) => {
    execution.receive(workerId, {
      type: 'hello',
      version: 1,
      inventory: { capabilities: ['computer:host'], platform: 'linux', containment },
    } as WorkerMessage);
    return execution.workers().find((worker) => worker.id === workerId)!.inventory.containment;
  };
  assert.deepEqual(
    inventoryOf({
      contained: true,
      form: 'guard',
      proxy: true,
      checkedAt: 5,
      reached: ['192.168.1.1'],
      extra: 'x',
    }),
    { contained: true, form: 'guard', proxy: true, checkedAt: 5 },
  );
  assert.deepEqual(
    inventoryOf({ contained: false, reason: 'guard_open', proxy: false, checkedAt: 6 }),
    { contained: false, reason: 'guard_open', proxy: false, checkedAt: 6 },
  );
  assert.equal(
    (inventoryOf({ contained: false, reason: 'guard_stale', checkedAt: 7 }) as { reason: string })
      .reason,
    'guard_stale',
  );
  assert.deepEqual(inventoryOf({ contained: 'yes', reason: 'made_up', checkedAt: 'later' }), {
    contained: false,
    reason: 'guard_probe_failed',
    proxy: false,
    checkedAt: 0,
  });
  assert.equal(inventoryOf(undefined), undefined);
});
