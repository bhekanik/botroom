import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import {
  mkdirSync,
  mkdtempSync,
  existsSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Execution } from '../../server/execution/execution.ts';
import { ComputerManager } from '../../server/computers/manager.ts';
import { WorkerHostProvider } from '../../server/computers/worker-host.ts';
import {
  ComputerHost,
  FALLBACK_ISOLATED_NETWORK,
  ISOLATED_NETWORK,
  detectIsolatedNetwork,
  pastaNetworkWith,
  validateComputerHost,
} from '../../workers/computer-host.mjs';
import { PERSON_COMMAND } from '../../workers/person-shell.ts';
import { WorkerAgent, loadConfig, validateConfig } from '../../workers/agent.mjs';
import { assertGuard } from '../../workers/computer-guard.ts';
import { createFakePodman, createFakeSystemdRun, FRESH_GUARD } from '../support/fake-podman.ts';
import { createHash } from 'node:crypto';
import { COMPUTER_FILE_BYTES, computerFileName } from '../../workers/protocol/computer-files.ts';
import { ComputerFileInputs } from '../../workers/computer-file-input.ts';
import type { TestContext } from 'node:test';
import type { ComputerHostSettings } from '../../workers/computer-host.mjs';
import type { ReceivedMessage } from '../../workers/agent.mjs';
import { fake as standIn } from '../support/fake.ts';
import type { PodmanContainer, PodmanState } from '../support/fake-podman.ts';
import type { WorkerMessage as CoordinatorReceived } from '../../server/execution/index.ts';
import type { ComputerProvider, LeaseGrant } from '../../server/computers/index.ts';

type FakePodman = ReturnType<typeof createFakePodman>;
type Reply = {
  id: string;
  labels: Record<string, string>;
  state: string;
  exitCode: number;
  output: string;
  mimeType: string;
  data: string;
};
type Frame = {
  type: string;
  id: string;
  op: string;
  args: Record<string, unknown>;
  timeoutMs: number;
  input?: { chunks?: unknown; bytes?: unknown; hash?: unknown };
  index?: number;
  data?: string;
};
type ReplyOnce = (reply: Parameters<WorkerAgent['sendComputerReply']>[0]) => Promise<void>;
type Shell = { exitCode: number; output: string; data: string; ok: boolean };
type HostError = Error & {
  code: string;
  definitive?: boolean;
  reason?: string;
  largest?: unknown;
  denials: unknown[];
};

const WS = 'workspace-1';
const labels = (overrides: Record<string, string> = {}) => ({
  botroomWorkspace: WS,
  botroomComputer: 'computer one',
  botroomOperation: 'op=with=equals',
  botroomRole: 'primary',
  ...overrides,
});
const safeApproval = { cloneSafe: true, identityFree: true, quiescent: true, sensitive: false };

function host(
  t: TestContext,
  {
    config = {},
    fake = createFakePodman(),
    stateDir = mkdtempSync(join(tmpdir(), 'botroom-computer-state-')),
    now,
  }: {
    config?: ComputerHostSettings;
    fake?: FakePodman;
    stateDir?: string;
    now?: () => number;
  } = {},
) {
  const computers = new ComputerHost(
    validateComputerHost({ enabled: true, podman: fake.path, ...config })!,
    { stateDir, now },
  );
  t.after(() => computers.close());
  const call = <R = Reply>(
    op: string,
    args: Record<string, unknown> = {},
    timeoutMs: number | null = 20_000,
  ) => computers.handle({ op, timeoutMs, args: { workspace: WS, ...args } }) as Promise<R>;
  return { computers, fake, call, stateDir };
}
const guarded = {
  guard: (computers: ComputerHost) => assertGuard(computers, { targets: ['127.0.0.1'] }),
  log: { log() {}, error() {} },
};
const touching = (calls: string[][], id: string) =>
  calls.filter((argv) => argv.includes(id) && !(argv[0] === 'container' && argv[1] === 'inspect'));

test('create runs one locked-down container with exact flags, no host mounts and round-tripping labels', async (t) => {
  const { fake, call } = host(t);
  const info = await call('create', {
    operationId: 'op',
    labels: labels(),
    timeoutMs: 60_000,
    checkpointId: null,
  });
  const run = fake.calls().find((argv) => argv[0] === 'run');
  assert.deepEqual(run, [
    'run',
    '--detach',
    '--pull=never',
    '--init',
    '--user=1000:1000',
    '--hostname=botroom-computer',
    '--cap-drop=ALL',
    '--cap-add=SYS_CHROOT',
    '--security-opt=no-new-privileges',
    '--memory=2g',
    '--cpus=1',
    '--pids-limit=512',
    '--shm-size=256m',
    '--tmpfs=/tmp:rw,nosuid,nodev,size=512m,mode=1777',
    `--network=${ISOLATED_NETWORK}`,
    `--label=botroomWorkspace=${WS}`,
    '--label=botroomComputer=computer one',
    '--label=botroomOperation=op=with=equals',
    '--label=botroomRole=primary',
    'localhost/botroom-computer:latest',
  ]);
  assert.equal(ISOLATED_NETWORK, 'pasta:--map-guest-addr,none');
  for (const forbidden of [
    /^-v$/,
    /^--volume/,
    /^--mount/,
    /^--privileged/,
    /^--network=host/,
    /^--device/,
    /^--userns=host/,
    /^--pid=host/,
    /^--ipc=host/,
    /^--cap-add(?!=SYS_CHROOT$)/,
  ]) {
    assert.equal(
      run.some((arg) => forbidden.test(arg)),
      false,
      `${forbidden} must not appear`,
    );
  }
  assert.deepEqual(info.labels, labels());
  assert.equal(info.state, 'running');
  assert.deepEqual((await call('inspect', { id: info.id })).labels, labels());
  assert.deepEqual(
    (await call<Reply[]>('list', { labels: { botroomWorkspace: WS } })).map((item) => item.labels),
    [labels()],
  );
  assert.equal(
    (await call('create', { operationId: 'op', labels: labels(), timeoutMs: 60_000 })).id,
    info.id,
  );
  assert.equal(fake.calls().filter((argv) => argv[0] === 'run').length, 1);
});

test('create fails closed and stops its container when cgroup limits are not in force', async (t) => {
  for (const missing of [{ limitsEnforced: false }, { recordLimits: false }]) {
    const fake = createFakePodman(missing);
    const { call } = host(t, { fake });
    await assert.rejects(
      call('create', { operationId: 'op', labels: labels(), timeoutMs: 60_000 }),
      (error: HostError) =>
        error.code === 'computer_limits_not_enforced' && error.definitive === false,
    );
    const [container] = Object.values(fake.state().containers);
    assert.equal(container!.State.Status, 'exited', 'stopped, not left running without limits');
    assert.ok(fake.calls().some((argv) => argv[0] === 'stop' && argv.at(-1) === container!.Id));
    assert.equal(
      fake.calls().some((argv) => argv[0] === 'rm'),
      false,
      'never removed',
    );
  }
  const { fake, call } = host(t);
  await call('create', { operationId: 'op', labels: labels(), timeoutMs: 60_000 });
  assert.deepEqual(
    fake
      .calls()
      .find((argv) => argv[0] === 'exec')!
      .slice(2),
    ['cat', '/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/cpu.max', '/sys/fs/cgroup/pids.max'],
  );
});

test('on a systemd host every launch, and only a launch, runs in its own scope under user.slice', async (t) => {
  const fake = createFakePodman({ cgroupManager: 'systemd' });
  const scope = createFakeSystemdRun();
  const computers = new ComputerHost(
    validateComputerHost({ enabled: true, podman: fake.path, pauseMode: 'stop' })!,
    {
      stateDir: mkdtempSync(join(tmpdir(), 'botroom-computer-state-')),
      platform: 'linux',
      systemdRun: scope.path,
      guardUnits: FRESH_GUARD,
    },
  );
  t.after(() => computers.close());
  const call = (op: string, args: Record<string, unknown> = {}) =>
    computers.handle({ op, timeoutMs: 20_000, args: { workspace: WS, ...args } }) as Promise<Reply>;
  const info = await call('create', {
    operationId: 'op',
    labels: labels(),
    timeoutMs: 60_000,
    checkpointId: null,
  });
  await call('pause', { id: info.id });
  await call('resume', { id: info.id, timeoutMs: 60_000 });
  const launched = scope.calls().map((argv) => argv.slice(argv.indexOf('--') + 2)[0]);
  assert.deepEqual(launched, ['run', 'start']);
  for (const argv of scope.calls()) assert.ok(argv.includes('--slice=user.slice'));
  assert.ok(fake.calls().some((argv) => argv[0] === 'stop'));
  assert.equal(fake.calls().filter((argv) => argv[0] === 'run' || argv[0] === 'start').length, 2);
});

test("containers not labelled for this workspace are never adopted, paused, resumed, committed or exec'd", async (t) => {
  const { fake, call } = host(t);
  const mine = await call('create', { operationId: 'mine', labels: labels(), timeoutMs: 60_000 });
  const foreign = 'f'.repeat(64);
  const unlabelled = 'e'.repeat(64);
  fake.update((state) => {
    state.containers[foreign] = standIn<PodmanContainer>({
      Id: foreign,
      State: { Status: 'running' },
      Config: { Labels: { ...labels(), botroomWorkspace: 'other' } },
      HostConfig: {},
    });
    state.containers[unlabelled] = standIn<PodmanContainer>({
      Id: unlabelled,
      State: { Status: 'running' },
      Config: { Labels: {} },
      HostConfig: {},
    });
  });
  fake.clearCalls();
  for (const id of [foreign, unlabelled]) {
    assert.equal(await call('inspect', { id }), null);
    await assert.rejects(call('pause', { id }), /computer_not_found/);
    await assert.rejects(call('resume', { id, timeoutMs: 60_000 }), /computer_not_found/);
    await assert.rejects(call('setTimeout', { id, timeoutMs: 60_000 }), /computer_not_found/);
    await assert.rejects(
      call('act', { id, action: { type: 'shell', command: 'id' } }),
      /computer_not_running/,
    );
    await assert.rejects(call('snapshot', { id, name: 'botroom-x' }), /computer_not_found/);
    await assert.rejects(call('validate', { id }), /desktop_not_running/);
    await assert.rejects(call('readFile', { id, path: 'report.bin' }), /computer_not_running/);
    assert.deepEqual(touching(fake.calls(), id), []);
  }
  assert.deepEqual(
    (await call<Reply[]>('list', { labels: { botroomWorkspace: WS } })).map((item) => item.id),
    [mine.id],
  );
  await assert.rejects(call('list', { labels: { botroomWorkspace: 'other' } }), /invalid_labels/);
  await assert.rejects(
    call('create', {
      operationId: 'x',
      labels: labels({ botroomWorkspace: 'other' }),
      timeoutMs: 60_000,
    }),
    /workspace_mismatch/,
  );
  assert.equal(fake.state().containers[foreign]!.State.Status, 'running');
  await assert.rejects(call('inspect', { id: '../etc' }), /invalid_computer_id/);
});

test('hostile type and shell text stays one argv element; only the in-container sh -lc sees the command', async (t) => {
  const { fake, call } = host(t);
  const { id } = await call('create', { operationId: 'op', labels: labels(), timeoutMs: 60_000 });
  const hostile = '--help"; touch /tmp/pwned; $(id) `id` \'quoted\' && echo "$HOME"\nnext line';
  fake.clearCalls();
  assert.deepEqual(await call('act', { id, action: { type: 'type', text: hostile } }), {
    ok: true,
  });
  const result = await call('act', {
    id,
    action: { type: 'shell', command: hostile, timeoutMs: 5000 },
  });
  const [type, shell] = fake
    .calls()
    .filter((argv) => argv[0] === 'exec' && !argv.includes('/usr/local/bin/botroom-restarts'));
  assert.deepEqual(type, [
    'exec',
    '--env=DISPLAY=:0',
    id,
    'xdotool',
    'type',
    '--delay',
    '2',
    '--',
    hostile,
  ]);
  assert.deepEqual(shell!.slice(0, 6), [
    'exec',
    '--env=DISPLAY=:0',
    id,
    'timeout',
    '--signal=TERM',
    '--kill-after=1s',
  ]);
  assert.match(shell![6]!, /^4\.5s$/);
  assert.deepEqual(shell!.slice(7), ['sh', '-lc', hostile]);
  for (const argv of [type, shell])
    assert.equal(argv!.filter((arg) => arg.includes('pwned')).length, 1);
  assert.equal(existsSync('/tmp/pwned'), false);
  fake.clearCalls();
  for (const person of ['yes', 1, null])
    await assert.rejects(
      call('act', { id, person, action: { type: 'shell', command: 'echo person' } }),
      /invalid_action/,
      `person: ${person} is neither a person nor the bot`,
    );
  assert.equal(
    fake.calls().some((argv) => argv.includes('echo person')),
    false,
    'a command with an unreadable author never runs as the bot',
  );
  assert.deepEqual(result, {
    exitCode: 0,
    output: `ran:${hostile}|stderr`,
    truncatedAtBytes: 65536,
  });
});

test('a protected computer is created with its profile label, reports it, and refuses any other profile value', async (t) => {
  const { fake, call } = host(t);
  const info = await call('create', {
    operationId: 'op',
    labels: labels({ botroomProfile: 'protected' }),
    timeoutMs: 60_000,
  });
  assert.deepEqual(info.labels, labels({ botroomProfile: 'protected' }));
  assert.ok(
    fake
      .calls()
      .some((argv) => argv[0] === 'run' && argv.includes('--label=botroomProfile=protected')),
  );
  assert.deepEqual(
    (await call('inspect', { id: info.id })).labels,
    labels({ botroomProfile: 'protected' }),
  );
  await assert.rejects(
    call('readFile', { id: info.id, path: '.config/session' }),
    /action_not_permitted/,
  );
  const data = Buffer.from('private');
  await assert.rejects(
    call('placeFile', {
      id: info.id,
      name: 'input.txt',
      bytes: data.length,
      data,
      hash: createHash('sha256').update(data).digest('hex'),
    }),
    /action_not_permitted/,
  );
  await assert.rejects(
    call('create', {
      operationId: 'op2',
      labels: labels({ botroomProfile: 'general' }),
      timeoutMs: 60_000,
    }),
    /invalid_labels/,
  );
  await assert.rejects(
    call('create', { operationId: 'op3', labels: labels({ other: 'x' }), timeoutMs: 60_000 }),
    /invalid_labels/,
  );
});

test('a read with its still returns the page when browse leaves the long value out and prints it as the text', async (t) => {
  const { fake, call } = host(t);
  const { id } = await call('create', { operationId: 'op', labels: labels(), timeoutMs: 60_000 });
  const frame = `/9j/${'A'.repeat(40_000)}`;
  const returned = JSON.stringify({
    url: 'https://example.com/',
    title: 'Example Domain',
    text: 'Example Domain',
    links: ['https://iana.org/domains/example'],
    frame,
  });
  fake.update((state) => {
    state.browse = {
      ok: true,
      isError: false,
      text: returned,
      value: null,
      valueUnavailable: true,
      logs: [],
      warnings: [
        'Execute result could not be represented as JSON value: JSON value exceeds 32768 bytes',
      ],
    };
  });
  assert.deepEqual(
    await call('act', { id, action: { type: 'browse', op: 'read', timeoutMs: 15_000 } }, 20_000),
    {
      ok: true,
      op: 'read',
      url: 'https://example.com/',
      title: 'Example Domain',
      frame: { mimeType: 'image/jpeg', data: frame },
      text: 'Example Domain',
      truncated: false,
      links: ['https://iana.org/domains/example'],
    },
  );
});

test('a browse step reads only stdout: the CLI timeout is a timeout, and its waits end inside the CLI limit', async (t) => {
  const { fake, call } = host(t);
  const { id } = await call('create', { operationId: 'op', labels: labels(), timeoutMs: 60_000 });
  const click = { type: 'browse', op: 'click', target: 'Login', timeoutMs: 15_000 };
  fake.update((state) => {
    state.browseStderr =
      'browse: Execute timed out after 13500ms. Pass --timeout-ms <ms> for longer runs.\n';
    state.browse = {
      ok: false,
      isError: true,
      text: 'Execute timed out after 13500ms.',
      diagnostic: 'execute-timeout',
      session: { connected: false, pageUrl: null },
    };
  });
  assert.deepEqual(await call('act', { id, action: click }, 20_000), {
    ok: false,
    op: 'click',
    error: 'browse_timeout',
  });
  fake.update((state) => {
    state.browse = { ok: true, value: { url: 'https://example.com/', title: 'Example' } };
  });
  assert.deepEqual(await call('act', { id, action: click }, 20_000), {
    ok: true,
    op: 'click',
    url: 'https://example.com/',
    title: 'Example',
  });
  const step = fake
    .calls()
    .filter((argv) => argv[0] === 'exec' && argv.includes('sh'))
    .at(-1)!
    .at(-1)!;
  const limit = Number(/--timeout-ms (\d+)/.exec(step)![1]);
  const waits = [
    ...fake
      .state()
      .browseInputs!.at(-1)!
      .matchAll(/timeout: (\d+)/g),
  ].map((m) => Number(m[1]));
  assert.ok(waits.length > 0 && waits.every((ms) => ms < limit), `waits ${waits} under ${limit}`);
});

function realStep(directory: string, command: string, input: string, ending: string) {
  const program = join(directory, 'browse'),
    report = join(directory, `${ending}.json`);
  writeFileSync(
    program,
    `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path');
const file = process.argv.at(-1), mode = name => fs.statSync(name).mode & 0o777;
fs.writeFileSync(process.env.REPORT + '.part', JSON.stringify({ file: mode(file), dir: mode(path.dirname(file)), text: fs.readFileSync(file, 'utf8') }));
fs.renameSync(process.env.REPORT + '.part', process.env.REPORT);
if (process.env.ENDING === 'timeout') setInterval(() => {}, 1000);
else process.exit(process.env.ENDING === 'failure' ? 1 : 0);
`,
    { mode: 0o755 },
  );
  const child = spawn('sh', ['-c', command.replaceAll('/usr/local/bin/browse', program)], {
    detached: true,
    env: { PATH: process.env.PATH, REPORT: report, ENDING: ending },
    stdio: ['pipe', 'ignore', 'ignore'],
  });
  child.stdin.end(input);
  const closed = once(child, 'close');
  return (async () => {
    for (const end = Date.now() + 10_000; !existsSync(report) && Date.now() < end;)
      await new Promise((wake) => setTimeout(wake, 10));
    if (ending === 'timeout') process.kill(-child.pid!, 'SIGTERM');
    await closed;
    return JSON.parse(readFileSync(report, 'utf8')) as {
      file: number;
      dir: number;
      text: string;
    };
  })();
}

test('a secret fill step reaches the computer on stdin, in a private per-step file that is removed after success, failure and timeout', async (t) => {
  const { fake, call } = host(t);
  const { id } = await call('create', {
    operationId: 'op',
    labels: labels({ botroomProfile: 'protected' }),
    timeoutMs: 60_000,
  });
  const secret = 'hunter2-value-7f3a';
  const fill = {
    type: 'browse',
    op: 'secret_fill',
    target: 'css=#password',
    credential: 'github_bot',
    secret,
    host: 'github.com',
    timeoutMs: 5000,
  };
  const steps = () => fake.calls().filter((argv) => argv[0] === 'exec' && argv.includes('sh'));
  const cleanups = () => fake.calls().filter((argv) => argv[0] === 'exec' && argv.at(-4) === 'rm');
  const dirOf = (argv: string[]) =>
    /mkdir -m 700 (\/tmp\/botroom-browse-[0-9a-f-]{36}) /.exec(argv.at(-1)!)?.[1];
  const ends = [
    ['success', () => {}, { ok: true, op: 'secret_fill', filled: true }, 5000],
    [
      'failure',
      (state) => {
        state.browseFail = 1;
      },
      { ok: false, op: 'secret_fill', error: 'browse_unavailable' },
      5000,
    ],
    [
      'timeout',
      (state) => {
        delete state.browseFail;
        state.browseHang = 10_000;
      },
      { ok: false, op: 'secret_fill', error: 'browse_timeout' },
      1000,
    ],
  ] satisfies [string, (state: PodmanState) => void, Record<string, unknown>, number][];
  const dirs: string[] = [];
  for (const [name, setup, outcome, timeoutMs] of ends) {
    fake.update(setup);
    fake.clearCalls();
    assert.deepEqual(await call('act', { id, action: fill }, timeoutMs), outcome, name);
    const [step] = steps();
    assert.deepEqual(
      step!.slice(0, 4),
      ['exec', '--interactive', '--env=DISPLAY=:0', id],
      `${name}: stdin is forwarded`,
    );
    assert.deepEqual(step!.slice(4, 6), ['sh', '-lc']);
    const dir = dirOf(step!);
    assert.ok(dir, `${name}: a private directory named for this step`);
    dirs.push(dir);
    const input = fake.state().browseInputs!.at(-1)!;
    assert.deepEqual(
      await realStep(fake.directory, step!.at(-1)!, input, name),
      { file: 0o600, dir: 0o700, text: input },
      `${name}: the step file is the account’s only, in a private directory`,
    );
    assert.equal(existsSync(dir), false, `${name}: the shell removes it when it exits`);
    assert.deepEqual(
      cleanups(),
      [['exec', id, 'rm', '-rf', '--', dir]],
      `${name}: the host removes it after the run, whatever happened`,
    );
    for (const argv of fake.calls())
      assert.equal(
        argv.some(
          (arg) => arg.includes(secret) || arg.includes(Buffer.from(secret).toString('base64')),
        ),
        false,
        `${name}: the value is never in argv`,
      );
    assert.ok(
      fake.state().browseInputs!.at(-1)!.includes(JSON.stringify(secret)),
      `${name}: the value arrived on stdin`,
    );
  }
  assert.equal(new Set(dirs).size, dirs.length, 'a new name for every step');
  assert.equal(
    fake.calls().some((argv) => argv.join(' ').includes('/tmp/botroom-browse.js')),
    false,
    'no shared step file',
  );
});

test('a computer that is gone or relabelled once it started is reported as not found, not as a host error', async (t) => {
  const gone = (error: HostError) =>
    error.code === 'computer_not_found' && error.definitive === false;
  const { computers, call } = host(t, { config: { pauseMode: 'stop' } });
  const owned = computers.owned.bind(computers);
  const lose = (after: number) => {
    let calls = 0;
    computers.owned = async (...args) => (++calls > after ? null : owned(...args));
  };
  lose(0);
  await assert.rejects(
    call('create', {
      operationId: 'gone-create',
      labels: labels({ botroomOperation: 'gone-create' }),
      timeoutMs: 60_000,
    }),
    gone,
  );
  computers.owned = owned;
  const { id } = await call('create', {
    operationId: 'gone-resume',
    labels: labels({ botroomOperation: 'gone-resume' }),
    timeoutMs: 60_000,
    home: 'a'.repeat(32),
  });
  await call('pause', { id });
  lose(1);
  await assert.rejects(call('resume', { id, timeoutMs: 60_000 }), gone);
  computers.owned = owned;
  await call('pause', { id });
  const stopped = await owned(id, WS, Date.now() + 20_000);
  assert.ok(stopped && computers.recreatable(stopped));
  lose(0);
  await assert.rejects(computers.recreate(stopped, WS, null, 60_000, Date.now() + 20_000), gone);
});

test("snapshots commit only labelled containers; copies start only from this workspace's snapshots", async (t) => {
  const { fake, call } = host(t);
  const source = await call('create', { operationId: 'op', labels: labels(), timeoutMs: 60_000 });
  const snapshot = await call('snapshot', { id: source.id, name: 'botroom-snap' });
  const commit = fake.calls().find((argv) => argv[0] === 'commit');
  assert.deepEqual(commit, [
    'commit',
    '--quiet',
    `--change=LABEL botroomWorkspace=${WS}`,
    '--change=LABEL botroomSnapshotName=botroom-snap',
    `--change=LABEL botroomSnapshotSource=${source.id}`,
    source.id,
    'localhost/botroom-snapshot:botroom-snap',
  ]);
  assert.equal(
    (await call('snapshot', { id: source.id, name: 'botroom-snap' })).id,
    snapshot.id,
    'same name is not captured twice',
  );
  assert.deepEqual(await call('listSnapshots', { sourceId: source.id, name: 'botroom-snap' }), [
    { id: snapshot.id, name: 'botroom-snap' },
  ]);
  await assert.rejects(
    call('snapshot', { id: source.id, name: 'botroom-x\nRUN evil' }),
    /invalid_snapshot_name/,
  );
  const copy = await call('create', {
    operationId: 'copy',
    labels: labels({ botroomOperation: 'copy', botroomRole: 'copy' }),
    timeoutMs: 60_000,
    checkpointId: snapshot.id,
  });
  assert.notEqual(copy.id, source.id);
  assert.equal(
    fake
      .calls()
      .filter((argv) => argv[0] === 'run')
      .at(-1)!
      .at(-1),
    snapshot.id,
  );
  assert.deepEqual(copy.labels, labels({ botroomOperation: 'copy', botroomRole: 'copy' }));
  await call('pause', { id: copy.id });
  const arbitrary = 'a'.repeat(64);
  fake.update((state) => {
    state.images[arbitrary] = {
      Id: arbitrary,
      Labels: { botroomSnapshotName: 'x', botroomWorkspace: 'other' },
      RepoTags: [],
    };
  });
  await assert.rejects(
    call('create', {
      operationId: 'other',
      labels: labels({ botroomOperation: 'other' }),
      timeoutMs: 60_000,
      checkpointId: arbitrary,
    }),
    (error: HostError) => error.code === 'checkpoint_not_found' && error.definitive,
  );
});

test('recorded deadlines survive a worker restart and pause expired desktops', async (t) => {
  let clock = 1_000_000;
  const fake = createFakePodman();
  const stateDir = mkdtempSync(join(tmpdir(), 'botroom-computer-state-'));
  const first = host(t, { fake, stateDir, now: () => clock });
  const { id } = await first.call('create', {
    operationId: 'op',
    labels: labels(),
    timeoutMs: 60_000,
  });
  first.computers.close();
  clock += 61_000;
  host(t, { fake, stateDir, now: () => clock });
  for (let i = 0; i < 50 && fake.state().containers[id]!.State.Status !== 'exited'; i++)
    await new Promise((done) => setTimeout(done, 20));
  assert.equal(fake.state().containers[id]!.State.Status, 'exited');
});

test('computer hosting is off unless the worker owner opts in', () => {
  assert.equal(validateComputerHost(undefined), null);
  assert.equal(validateComputerHost({ enabled: false }), null);
  assert.throws(
    () => validateComputerHost({ enabled: true, privileged: true } as ComputerHostSettings),
    /accepts only/,
  );
  assert.throws(() => validateComputerHost({ enabled: true, podman: 'podman' }), /absolute/);
  assert.throws(() => validateComputerHost({ enabled: true, network: 'host' }), /isolated or none/);
  const fake = createFakePodman();
  const path = process.env.PATH;
  process.env.PATH = `${fake.directory}:${path}`;
  try {
    assert.match(validateComputerHost({ enabled: true })!.podman, /podman$/);
  } finally {
    process.env.PATH = path;
  }
  assert.equal(
    validateComputerHost({ enabled: true, podman: fake.path, network: 'none' })!.network,
    'none',
  );
});

test('a host-enabled config file loaded through loadConfig still advertises computer:host on a real WorkerAgent', async (t) => {
  const fake = createFakePodman();
  const root = mkdtempSync(join(tmpdir(), 'botroom-config-'));
  const workspace = join(root, 'scratch');
  mkdirSync(workspace);
  const path = join(root, 'worker.json');
  writeFileSync(
    path,
    JSON.stringify({
      coordinatorUrl: 'http://127.0.0.1:9',
      name: 'buildhost',
      stateDir: join(root, 'state'),
      workspaces: { scratch: workspace },
      computerHost: { enabled: true, podman: fake.path },
    }),
  );
  const config = loadConfig(path);
  assert.equal(config.computerHost!.enabled, true);
  assert.deepEqual(validateConfig(config).computerHost, config.computerHost);
  const agent = new WorkerAgent(config, { send: () => {}, ...guarded });
  t.after(() => agent.close());
  assert.ok(agent.computers, 'the agent built a ComputerHost');
  assert.ok((await agent.inventory()).capabilities.includes('computer:host'));
  assert.ok((await agent.inventory()).capabilities.includes('computer:files'));
  assert.ok((await agent.inventory()).capabilities.includes('computer:home-clear'));
});

class Socket extends EventEmitter {
  readyState = 1;
  messages: Frame[] = [];
  send(message: string, callback?: () => void) {
    this.messages.push(JSON.parse(message));
    callback?.();
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.emit('close');
  }
  reply(message: unknown) {
    this.emit('message', Buffer.from(JSON.stringify(message)));
  }
}
function coordinator(t: TestContext) {
  const db = new DatabaseSync(':memory:');
  const execution = new Execution(db);
  const provider = new WorkerHostProvider({ execution });
  provider.bindWorkspace(WS);
  t.after(() => {
    provider.close();
    execution.close();
    db.close();
  });
  const pair = (name: string, granted: string[], advertised = granted) => {
    const { code } = execution.createEnrollment({ capabilities: granted, botIds: ['*'] });
    const identity = execution.enroll({ code, name });
    const socket = new Socket();
    execution.attach(identity.workerId, socket);
    execution.receive(
      identity.workerId,
      standIn<CoordinatorReceived>({
        type: 'hello',
        version: 1,
        inventory: { capabilities: advertised, platform: 'linux' },
      }),
    );
    return { ...identity, socket };
  };
  return { execution, provider, pair };
}
const LOCAL = 'c'.repeat(64);
const info = { id: LOCAL, state: 'running', labels: labels() };

test('only a connected worker that both advertises and was granted computer:host is ever used', async (t) => {
  const { provider, pair } = coordinator(t);
  const notGranted = pair('advertises only', ['tool:node'], ['tool:node', 'computer:host']);
  const notAdvertising = pair('granted only', ['computer:host'], []);
  assert.deepEqual(provider.hosts(), []);
  await assert.rejects(
    provider.create({
      operationId: 'op',
      labels: labels(),
      timeoutMs: 60_000,
      deadline: Date.now() + 30_000,
    }),
    (error: HostError) => error.code === 'computer_host_unavailable' && error.definitive === true,
  );
  await assert.rejects(
    provider.inspect(`${notGranted.workerId}/${LOCAL}`),
    /computer_host_unavailable/,
  );
  await assert.rejects(
    provider.inspect(`${notAdvertising.workerId}/${LOCAL}`),
    /computer_host_unavailable/,
  );
  await assert.rejects(
    provider.list({ labels: { botroomWorkspace: WS } }),
    /computer_host_unavailable/,
  );
  assert.deepEqual([...notGranted.socket.messages, ...notAdvertising.socket.messages], []);
  const host = pair('host', ['computer:host']);
  assert.deepEqual(
    provider.hosts().map((worker) => worker.id),
    [host.workerId],
  );
});

test('late, foreign and other-session replies are ignored; a disconnect fails the call without replay', async (t) => {
  const { execution, provider, pair } = coordinator(t);
  const worker = pair('host', ['computer:host']);
  const other = pair('other', ['computer:host']);
  const late = provider.inspect(`${worker.workerId}/${LOCAL}`).catch((error) => error);
  const timed = provider.validate(`${worker.workerId}/${LOCAL}`, { deadline: Date.now() + 50 });
  await assert.rejects(timed, /computer_host_timeout/);
  const timedRequest = worker.socket.messages.at(-1)!;
  worker.socket.reply({
    type: 'computer_result',
    id: timedRequest.id,
    ok: true,
    result: { ready: true },
  });
  const [request] = worker.socket.messages;
  worker.socket.reply({ type: 'computer_result', id: 'unknown', ok: true, result: info });
  other.socket.reply({
    type: 'computer_result',
    id: request!.id,
    ok: true,
    result: { ...info, state: 'paused' },
  });
  const replacement = new Socket();
  execution.attach(worker.workerId, replacement);
  const failed = await late;
  assert.equal(failed.code, 'computer_host_disconnected');
  assert.notEqual(failed.definitive, true);
  worker.socket.reply({ type: 'computer_result', id: request!.id, ok: true, result: info });
  replacement.reply({ type: 'computer_result', id: request!.id, ok: true, result: info });
  assert.equal(provider.pending.size, 0);
  assert.equal(replacement.messages.length, 0, 'nothing was re-sent on the new session');
});

test('a home file crosses the host RPC at 25 MiB with its hash checked, without widening other calls', async (t) => {
  const { provider, pair } = coordinator(t);
  const worker = pair('host', ['computer:host', 'computer:files']);
  const directory = mkdtempSync(join(tmpdir(), 'botroom-file-rpc-'));
  const agent = new WorkerAgent(
    {
      coordinatorUrl: 'http://127.0.0.1:9',
      name: 'S101 files',
      stateDir: join(directory, 'state'),
      workspaces: { scratch: directory },
    },
    { send: (message) => worker.socket.reply(message) },
  );
  t.after(() => agent.close());
  const path = 'reports/report.unknown',
    data = Buffer.alloc(COMPUTER_FILE_BYTES, 0x61);
  const payload = {
    name: computerFileName(path),
    bytes: data.length,
    hash: createHash('sha256').update(data).digest('hex'),
    data: data.toString('base64'),
  };
  const read = provider.readFile(`${worker.workerId}/${LOCAL}`, path);
  await (agent.sendComputerReply as ReplyOnce)({
    type: 'computer_result',
    id: worker.socket.messages.at(-1)!.id,
    ok: true,
    result: payload,
  });
  assert.deepEqual((await read).bytes, data);
  const corrupt = provider.readFile(`${worker.workerId}/${LOCAL}`, path);
  const corruptRefused = assert.rejects(corrupt, /invalid_computer_result/);
  await (agent.sendComputerReply as ReplyOnce)({
    type: 'computer_result',
    id: worker.socket.messages.at(-1)!.id,
    ok: true,
    result: { ...payload, hash: '0'.repeat(64) },
  });
  await corruptRefused;
  const screenshot = provider.act(`${worker.workerId}/${LOCAL}`, { type: 'screenshot' });
  const refused = assert.rejects(screenshot, /invalid_computer_result/);
  await (agent.sendComputerReply as ReplyOnce)({
    type: 'computer_result',
    id: worker.socket.messages.at(-1)!.id,
    ok: true,
    result: payload,
  });
  await refused;
  const old = pair('old host', ['computer:host']);
  await assert.rejects(
    provider.readFile(`${old.workerId}/${LOCAL}`, path),
    /computer_host_file_update_required/,
  );
  await assert.rejects(
    provider.removeHome({ home: 'a'.repeat(32), hostId: old.workerId, reason: 'home_cleared' }),
    /computer_host_clear_update_required/,
  );
  assert.equal(old.socket.messages.length, 0, 'an old host receives no unsupported operation');

  const receiver = new ComputerFileInputs();
  const current = pair(
    'input host',
    ['computer:host'],
    ['computer:host', 'computer:files', 'egress:proxy'],
  );
  const placed = provider.placeFile(`${current.workerId}/${LOCAL}`, {
    name: 'data.bin',
    bytes: data,
    hash: payload.hash,
  });
  let index = 0;
  while (true) {
    const message = current.socket.messages[index];
    if (!message) {
      await new Promise((resolve) => setImmediate(resolve));
      continue;
    }
    index++;
    assert.ok(Buffer.byteLength(JSON.stringify(message)) <= 65536);
    if (message.type === 'computer_file_chunk') receiver.chunk(current.socket, message);
    else {
      assert.deepEqual(receiver.take(current.socket, message.id, message.input), data);
      current.socket.reply({
        type: 'computer_result',
        id: message.id,
        ok: true,
        result: { path: '~/inbox/data.bin', bytes: data.length, hash: payload.hash },
      });
      break;
    }
  }
  assert.equal((await placed).hash, payload.hash);
  let allowed = true;
  const stopped = provider.placeFile(
    `${current.workerId}/${LOCAL}`,
    { name: 'data.bin', bytes: data, hash: payload.hash },
    {
      assertCurrent: () => {
        if (!allowed) throw new Error('Stopped');
      },
    },
  );
  allowed = false;
  await assert.rejects(stopped, /Stopped/);
  assert.equal(
    current.socket.messages.at(-1)!.type,
    'computer_file_chunk',
    'Stop prevents the write envelope',
  );
  receiver.drop(current.socket);
});

test('incoming file frames reject corruption, another session, reordering, expiry and unbounded empty chunks', () => {
  let now = 0;
  const input = new ComputerFileInputs({ now: () => now }),
    socket = {},
    foreign = {};
  const data = Buffer.from('private bytes'),
    hash = createHash('sha256').update(data).digest('hex');
  const chunk = (id: string, index = 0, bytes = data) =>
    input.chunk(socket, { id, index, data: bytes.toString('base64') });
  const take = (id: string, extra: Record<string, unknown> = {}, peer = socket) =>
    input.take(peer, id, { chunks: 1, bytes: data.length, hash, ...extra });
  chunk('scope');
  assert.throws(() => take('scope', {}, foreign), /invalid_computer_file_input/);
  assert.deepEqual(take('scope'), data);
  chunk('hash');
  assert.throws(() => take('hash', { hash: '0'.repeat(64) }), /invalid_computer_file_input/);
  chunk('order', 1);
  assert.throws(() => take('order'), /invalid_computer_file_input/);
  input.chunk(socket, { id: 'base64', index: 0, data: '!!!!' });
  assert.throws(() => take('base64'), /invalid_computer_file_input/);
  chunk('expiry');
  now = 30_000;
  assert.throws(() => take('expiry'), /invalid_computer_file_input/);
  chunk('empty', 0, Buffer.alloc(0));
  chunk('empty', 1, Buffer.alloc(0));
  assert.throws(() => take('empty'), /invalid_computer_file_input/);
  chunk('close');
  input.drop(socket);
  assert.throws(() => take('close'), /invalid_computer_file_input/);
});

test('a failed call whose proxy crossings do not fit one frame sends them in chunks, and the coordinator records them', async (t) => {
  const { provider, pair } = coordinator(t);
  const worker = pair('host', ['computer:host']);
  const seen: unknown[] = [];
  provider.onEgressCrossings = (scope, list) => seen.push(...list);
  const pending = provider.act(
    `${worker.workerId}/${'c'.repeat(64)}`,
    { type: 'screenshot' },
    { deadline: Date.now() + 30_000, egress: [], jobId: 'job-1' },
  );
  const request = worker.socket.messages.at(-1)!;
  const crossings = Array.from({ length: 600 }, (_, i) => ({
    id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    jobId: 'job-1',
    kind: 'browser',
    capabilityId: null,
    host: 'example.com',
    range: null,
    openedAt: i,
    closed: false,
    bytesOut: null,
    bytesIn: null,
  }));
  const frames: unknown[] = [];
  const root = mkdtempSync(join(tmpdir(), 'botroom-reply-'));
  mkdirSync(join(root, 'w'));
  const agent = new WorkerAgent(
    {
      coordinatorUrl: 'http://127.0.0.1:9',
      name: 'w',
      stateDir: join(root, 'state'),
      workspaces: { w: join(root, 'w') },
    },
    { send: (message) => frames.push(message) },
  );
  t.after(() => agent.close());
  await (agent.sendComputerReply as ReplyOnce)({
    type: 'computer_result',
    id: request.id,
    ok: false,
    error: 'egress_unavailable',
    definitive: true,
    denials: [{ host: 'accounts.google.com', reason: 'not_allowed', at: 1 }],
    crossings,
  });
  assert.ok(
    frames.length > 2 &&
      frames.every((frame) => Buffer.byteLength(JSON.stringify(frame)) <= 64 * 1024),
  );
  for (const frame of frames) worker.socket.reply(frame);
  await assert.rejects(
    pending,
    (error: HostError) =>
      error.code === 'egress_unavailable' &&
      error.definitive === true &&
      error.denials.length === 1,
  );
  assert.deepEqual(seen, crossings);

  for (const order of [
    [1, 0],
    [0, 0],
    [0, 2],
  ]) {
    const reordered = provider.inspect(`${worker.workerId}/${LOCAL}`);
    const refused = assert.rejects(reordered, /invalid_computer_result/);
    const { id } = worker.socket.messages.at(-1)!;
    const parts = [' ', JSON.stringify(info)];
    order.forEach((index, at) =>
      worker.socket.reply({
        type: 'computer_chunk',
        id,
        index,
        data: Buffer.from(parts[at]!).toString('base64'),
      }),
    );
    worker.socket.reply({ type: 'computer_result', id, ok: true, chunks: 2 });
    await refused;
  }
});

test('with no host connected the manager reports waiting_resource and keeps no stuck intent', async (t) => {
  const { execution, provider } = coordinator(t);
  const db = new DatabaseSync(':memory:');
  const manager = new ComputerManager({
    db,
    provider,
    config: { enabled: true, budgetMinutes: 100 },
    tickMs: 0,
  });
  t.after(async () => {
    await manager.close();
    db.close();
  });
  assert.equal(manager.enabled, true, 'the worker provider needs no API key');
  assert.equal(provider.workspace, manager.data.workspaceId);
  const result = await manager.acquire('job');
  assert.deepEqual(
    [result.status, result.reason],
    ['waiting_resource', 'computer_host_unavailable'],
  );
  assert.deepEqual(manager.status().computers, []);
  assert.equal(execution.workers().length, 0);
  for (const config of [
    { enabled: false, budgetMinutes: 100 },
    { enabled: true, budgetMinutes: 0 },
  ]) {
    const other = new DatabaseSync(':memory:');
    const disabled = new ComputerManager({
      db: other,
      provider: standIn<ComputerProvider>({ configured: () => true }),
      config,
      tickMs: 0,
    });
    assert.equal(disabled.enabled, false);
    await disabled.close();
    other.close();
  }
});

test('end to end: two chats get two isolated desktops on the worker; a third waits at the host’s cap', async (t) => {
  const fake = createFakePodman({ screenshotBytes: 150_000 });
  const root = mkdtempSync(join(tmpdir(), 'botroom-e2e-'));
  const workspace = join(root, 'scratch');
  mkdirSync(workspace);
  const { execution, provider } = coordinator(t);
  const { code } = execution.createEnrollment({ capabilities: ['computer:host'], botIds: ['*'] });
  const identity = execution.enroll({ code, name: 'buildhost' });
  const socket = new Socket();
  let largest = 0;
  const agent = new WorkerAgent(
    {
      coordinatorUrl: 'http://127.0.0.1:9',
      name: 'buildhost',
      stateDir: join(root, 'state'),
      workspaces: { scratch: workspace },
      computerHost: { enabled: true, podman: fake.path },
    },
    {
      send: (message) => {
        largest = Math.max(largest, Buffer.byteLength(JSON.stringify(message)));
        setImmediate(() => socket.reply(message));
      },
      ...guarded,
    },
  );
  t.after(() => agent.close());
  socket.send = (message) => {
    setImmediate(() => {
      void agent.handleMessage(JSON.parse(message));
    });
  };
  execution.attach(identity.workerId, socket);
  const inventory = await agent.inventory();
  assert.ok(inventory.capabilities.includes('computer:host'));
  execution.receive(
    identity.workerId,
    standIn<CoordinatorReceived>({ type: 'hello', version: 1, inventory }),
  );

  const db = new DatabaseSync(':memory:');
  let clock = Date.now();
  const manager = new ComputerManager({
    db,
    provider,
    tickMs: 0,
    now: () => clock,
    config: { enabled: true, budgetMinutes: 100, templateApprovalId: 'owner-template' },
    approveCheckpoint: async (id) => (id === 'owner-template' ? safeApproval : false),
  });
  t.after(async () => {
    await manager.close();
    db.close();
  });
  const first = (await manager.acquire('chat-one')) as LeaseGrant;
  assert.equal(first.status, 'leased');
  assert.match(first.providerId!, new RegExp(`^${identity.workerId}/[0-9a-f]{64}$`));
  const screenshot = (await manager.act(first, { type: 'screenshot' })) as Shell;
  assert.ok(
    Buffer.from(screenshot.data, 'base64').equals(
      Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        Buffer.alloc(150_000, 7),
      ]),
    ),
    'every byte of the screenshot crosses the chunked reply',
  );
  assert.ok(
    largest <= 60 * 1024,
    `every worker frame fits the 64 KiB WebSocket limit (largest ${largest})`,
  );
  assert.equal(
    ((await manager.act(first, { type: 'shell', command: 'echo hi' })) as Shell).output,
    'ran:echo hi|stderr',
  );
  clock += 3 * 60 * 60_000;
  await manager.reconcile();
  assert.equal(((await manager.acquire('chat-one')) as LeaseGrant).leaseId, first.leaseId);
  assert.equal(
    ((await manager.act(first, { type: 'shell', command: 'still running' })) as Shell).exitCode,
    0,
  );
  assert.equal(agent.computers!.timers.size, 0, 'the real host handler has no lifetime timer');
  const [second, third] = (await Promise.all([
    manager.acquire('chat-two'),
    manager.acquire('chat-three'),
  ])) as [LeaseGrant, LeaseGrant];
  assert.equal(second.status, 'leased');
  assert.notEqual(second.providerId, first.providerId);
  assert.equal(third.reason, 'computer_host_capacity');
  const containers = Object.values(fake.state().containers);
  assert.equal(containers.length, 2);
  assert.equal(containers.filter((c) => c.State.Status === 'running').length, 2);
  assert.ok(containers.every((c) => c.Config.Labels.botroomWorkspace === manager.data.workspaceId));
  await manager.release(first);
  await manager.release(second);
  assert.ok(Object.values(fake.state().containers).every((c) => c.State.Status === 'exited'));
  const reconciled = await manager.reconcile();
  assert.ok(reconciled.computers.every((c) => c.state === 'paused' && !c.orphan));
  assert.equal(
    fake.calls().some((argv) => argv[0] === 'rm' || argv[0] === 'kill'),
    false,
  );
});

async function hostedManager(
  t: TestContext,
  fake: FakePodman,
  { withhold = [] }: { withhold?: string[] } = {},
) {
  const root = mkdtempSync(join(tmpdir(), 'botroom-person-'));
  const workspace = join(root, 'scratch');
  mkdirSync(workspace);
  const { execution, provider } = coordinator(t);
  const { code } = execution.createEnrollment({
    capabilities: ['computer:host', 'computer:person-shell-4', 'computer:person-desktop'],
    botIds: ['*'],
  });
  const identity = execution.enroll({ code, name: 'buildhost' });
  const socket = new Socket();
  const agent = new WorkerAgent(
    {
      coordinatorUrl: 'http://127.0.0.1:9',
      name: 'buildhost',
      stateDir: join(root, 'state'),
      workspaces: { scratch: workspace },
      computerHost: { enabled: true, podman: fake.path },
    },
    {
      send: (message) => {
        setImmediate(() => socket.reply(message));
      },
      ...guarded,
    },
  );
  t.after(() => agent.close());
  socket.send = (message) => {
    setImmediate(() => {
      void agent.handleMessage(JSON.parse(message));
    });
  };
  execution.attach(identity.workerId, socket);
  const inventory = await agent.inventory();
  execution.receive(
    identity.workerId,
    standIn<CoordinatorReceived>({
      type: 'hello',
      version: 1,
      inventory: {
        ...inventory,
        capabilities: inventory.capabilities.filter((c) => !withhold.includes(c)),
      },
    }),
  );
  const db = new DatabaseSync(':memory:');
  const manager = new ComputerManager({
    db,
    provider,
    tickMs: 0,
    config: { enabled: true, budgetMinutes: 100, templateApprovalId: 'owner-template' },
    approveCheckpoint: async (id) => (id === 'owner-template' ? safeApproval : false),
  });
  t.after(async () => {
    await manager.close();
    db.close();
  });
  return { manager, inventory };
}

test('a person’s shell on a bot’s computer runs no start file the bot wrote, after a stop and start too (D-843)', async (t) => {
  const fake = createFakePodman({
    realShell: true,
    containerEnv: {
      SSH_CLIENT: '10.0.0.1 22 22',
      SSH2_CLIENT: '10.0.0.1 22 22',
      SSH_CONNECTION: '10.0.0.1 1 10.0.0.2 22',
      SSH_TTY: '/dev/pts/0',
    },
  });
  const { manager, inventory } = await hostedManager(t, fake);
  assert.ok(inventory.capabilities.includes('computer:person-shell-4'));
  const bot = (await manager.acquire('bot-job', { botId: 'bot-1' })) as LeaseGrant;
  assert.equal(bot.status, 'leased');
  const plant = (await manager.act(bot, {
    type: 'shell',
    command: [
      `printf '%s\\n' 'echo BOT-PROFILE-RAN; : > "$HOME/profile-ran"' >> "$HOME/.profile"`,
      `printf '%s\\n' 'echo BOT-BASHRC-RAN; : > "$HOME/bashrc-ran"' >> "$HOME/.bashrc"`,
      `printf '%s\\n' 'echo BOT-BASH-PROFILE-RAN' >> "$HOME/.bash_profile"`,
    ].join(' && '),
  })) as Shell;
  assert.equal(plant.exitCode, 0, plant.output);
  await manager.release(bot);
  const person = (await manager.acquire('person-job', { botId: 'bot-1' })) as LeaseGrant;
  assert.equal(person.status, 'leased');
  assert.equal(
    person.providerId,
    bot.providerId,
    'the person’s session is the bot’s computer and home',
  );
  const home = fake.volumeDir(Object.values(fake.state().containers)[0]!.volume!);
  assert.match(readFileSync(join(home, '.profile'), 'utf8'), /BOT-PROFILE-RAN/);
  fake.clearCalls();
  const ran = (await manager.act(
    person,
    { type: 'shell', command: 'echo person; bash -c "echo person-bash"' },
    null,
    { byPerson: true },
  )) as Shell;
  assert.equal(ran.exitCode, 0, ran.output);
  assert.equal(ran.output, 'person\nperson-bash\n', 'only the person’s own command ran');
  assert.equal(existsSync(join(home, 'profile-ran')), false);
  assert.equal(existsSync(join(home, 'bashrc-ran')), false);
  const probe = (await manager.act(
    person,
    {
      type: 'shell',
      command:
        'if [ -S /dev/stdin ]; then echo socket; else echo not-a-socket; fi; env | grep -c "^SSH" || true',
    },
    null,
    { byPerson: true },
  )) as Shell;
  assert.equal(probe.output, 'not-a-socket\n0\n');
  const exec = fake
    .calls()
    .find((argv) => argv[0] === 'exec' && argv.includes('echo person; bash -c "echo person-bash"'));
  assert.deepEqual(
    exec!.slice(exec!.indexOf('/usr/bin/env')).filter((arg) => !/^\d/.test(arg)),
    [
      '/usr/bin/env',
      '-u',
      'BASH_ENV',
      '-u',
      'ENV',
      '-u',
      'SSH_CLIENT',
      '-u',
      'SSH2_CLIENT',
      '-u',
      'SSH_CONNECTION',
      '-u',
      'SSH_TTY',
      '-u',
      'XDG_CONFIG_HOME',
      '-u',
      'XDG_DATA_HOME',
      '-u',
      'XDG_CACHE_HOME',
      '-u',
      'XDG_STATE_HOME',
      '-u',
      'CURL_HOME',
      '/usr/bin/timeout',
      '--signal=TERM',
      '--kill-after=1s',
      '/bin/sh',
      '-c',
      PERSON_COMMAND[2],
      'botroom-person',
      'echo person; bash -c "echo person-bash"',
    ],
  );
  const where = (await manager.act(
    person,
    {
      type: 'shell',
      command:
        'pwd; echo "$HOME"; ls -A | tr "\\n" " "; echo; wc -c < .curlrc | tr -d " "; test -f "$BOTROOM_BOT_HOME/.profile" && echo reachable',
    },
    null,
    { byPerson: true },
  )) as Shell;
  const [cwd, personHome, entries, curlrc, reachable] = where.output.trim().split('\n');
  assert.equal(realpathSync(dirname(cwd!)), realpathSync('/tmp'));
  assert.match(cwd!, /\/botroom-person\.\w{8}$/);
  assert.equal(personHome, cwd);
  assert.deepEqual([entries!.trim(), curlrc, reachable], ['.curlrc', '0', 'reachable']);
  assert.equal(existsSync(cwd!), false, 'the folder is removed after the command');
  await assert.rejects(
    manager.act(person, { type: 'browse', op: 'read' }, null, { byPerson: true }),
    /action_not_permitted/,
  );
  assert.equal(
    fake.calls().some((argv) => argv.some((arg) => String(arg).includes('botroom-browse'))),
    false,
  );
  await manager.release(person);
  const again = (await manager.acquire('bot-job-2', { botId: 'bot-1' })) as LeaseGrant;
  assert.match(
    ((await manager.act(again, { type: 'shell', command: 'echo bot' })) as Shell).output,
    /BOT-PROFILE-RAN[\s\S]*bot/,
  );
  await manager.release(again);
});

test('a host that has not said it runs a person’s shell safely is never sent one; the lease stays usable (D-843)', async (t) => {
  const fake = createFakePodman({ realShell: true });
  const { manager } = await hostedManager(t, fake, { withhold: ['computer:person-shell-4'] });
  const person = (await manager.acquire('person-job', { botId: 'bot-1' })) as LeaseGrant;
  fake.clearCalls();
  await assert.rejects(
    manager.act(person, { type: 'shell', command: 'echo person' }, null, { byPerson: true }),
    /person_shell_update_required/,
  );
  assert.equal(
    fake.calls().some((argv) => argv.includes('echo person')),
    false,
    'nothing reached the host',
  );
  assert.equal(
    (
      (await manager.act(person, { type: 'click', x: 1, y: 1, button: 'left' }, null, {
        byPerson: true,
      })) as Shell
    ).ok,
    true,
  );
  assert.equal(manager.checkLease(person).state, 'running');
  await manager.release(person);
});

test('a bot gets the page text, form controls and fill count from its host after each browse step (D-1285)', async (t) => {
  const fake = createFakePodman();
  const { manager } = await hostedManager(t, fake);
  const bot = (await manager.acquire('bot-job', { botId: 'bot-1' })) as LeaseGrant;
  const controls = [
    { tag: 'input', role: 'text', text: 'Postcode', name: 'postcode' },
    { tag: 'button', role: 'submit', text: 'Show prices', name: null },
  ];
  const page = { url: 'https://example.com/quote', title: 'Quote' };
  const step = async (action: Record<string, unknown>, value: Record<string, unknown>) => {
    fake.update((state) => {
      state.browse = { ok: true, value: { ...page, ...value } };
    });
    return manager.act(bot, { type: 'browse', ...action });
  };
  assert.deepEqual(await step({ op: 'read' }, { text: 'hello', links: [], controls }), {
    ok: true,
    op: 'read',
    ...page,
    text: 'hello',
    truncated: false,
    links: [],
    controls,
  });
  for (const action of [
    { op: 'open', url: page.url },
    { op: 'click', target: 'Show prices' },
    { op: 'back' },
  ])
    assert.deepEqual(await step(action, { text: 'hello', controls }), {
      ok: true,
      op: action.op,
      ...page,
      text: 'hello',
      controls,
    });
  const fields = [
    { target: 'label=Postcode', text: 'AB1 2CD' },
    { target: 'label=Town', text: 'Leeds' },
  ];
  assert.deepEqual(
    await step(
      { op: 'fill', fields },
      { text: 'hello', controls, filled: 1, failed: ['label=Town: not found'] },
    ),
    {
      ok: true,
      op: 'fill',
      ...page,
      text: 'hello',
      controls,
      filled: 1,
      failed: ['label=Town: not found'],
    },
  );
  await manager.release(bot);
});

test('a host that has not said its labels leave out typed values has the labels of its input fields removed (D-1285)', async (t) => {
  const fake = createFakePodman();
  const { manager } = await hostedManager(t, fake, { withhold: ['computer:browse-labels'] });
  const bot = (await manager.acquire('bot-job', { botId: 'bot-1' })) as LeaseGrant;
  fake.update((state) => {
    state.browse = {
      ok: true,
      value: {
        url: 'https://example.com/login',
        title: 'Sign in',
        text: 'Sign in',
        controls: [
          { tag: 'input', role: 'password', text: 'typed-by-hand', name: 'pw' },
          { tag: 'input', role: 'button', text: 'typed-by-hand', name: null },
          { tag: 'textarea', role: null, text: 'typed-by-hand', name: 'note' },
          { tag: 'button', role: 'submit', text: 'Continue', name: null },
        ],
      },
    };
  });
  for (const op of ['read', 'back']) {
    const outcome = (await manager.act(bot, { type: 'browse', op })) as { controls: unknown };
    assert.deepEqual(outcome.controls, [
      { tag: 'input', role: 'password', text: '', name: 'pw' },
      { tag: 'textarea', role: null, text: '', name: 'note' },
      { tag: 'button', role: 'submit', text: 'Continue', name: null },
    ]);
  }
  await manager.release(bot);
});

const PERSON_DESKTOP = { 'org.botroom.person-desktop': '2' };
const starts = (fake: FakePodman) =>
  fake
    .calls()
    .filter(
      (argv) =>
        argv[0] === 'start' ||
        argv[0] === 'run' ||
        (argv[0] === 'exec' && argv.includes('botroom-ready')),
    );

test('a person’s own session starts a bot’s computer only from an image whose desktop runs nothing from the bot’s home (D-849)', async (t) => {
  const fake = createFakePodman();
  const { manager, inventory } = await hostedManager(t, fake);
  assert.ok(inventory.capabilities.includes('computer:person-desktop'));
  const bot = (await manager.acquire('bot-job', { botId: 'bot-1' })) as LeaseGrant;
  assert.equal(bot.status, 'leased');
  await manager.release(bot);
  fake.clearCalls();
  const refused = await manager.acquire('person-job', { botId: 'bot-1', person: true });
  assert.equal(refused.status, 'waiting_resource');
  assert.equal(refused.reason, 'person_desktop_update_required');
  assert.deepEqual(starts(fake), [], 'nothing started and nothing ran in the guest');
  assert.ok(Object.values(fake.state().containers).every((c) => c.State.Status === 'exited'));
  const again = (await manager.acquire('bot-job-2', { botId: 'bot-1' })) as LeaseGrant;
  assert.equal(again.status, 'leased');
  await manager.release(again);
  const rebuild = (id: string, Labels: Record<string, string>) =>
    fake.update((state) => {
      for (const image of Object.values(state.images))
        image.RepoTags = image.RepoTags.filter(
          (tag) => tag !== 'localhost/botroom-computer:latest',
        );
      state.images[id] = { Id: id, Labels, RepoTags: ['localhost/botroom-computer:latest'] };
    });
  rebuild('d'.repeat(64), { 'org.botroom.person-desktop': '1' });
  fake.clearCalls();
  const first = await manager.acquire('person-job', { botId: 'bot-1', person: true });
  assert.equal(first.reason, 'person_desktop_update_required');
  assert.deepEqual(starts(fake), [], 'nothing started from the first D-849 image');
  rebuild('e'.repeat(64), PERSON_DESKTOP);
  const person = (await manager.acquire('person-job', {
    botId: 'bot-1',
    person: true,
  })) as LeaseGrant;
  assert.equal(person.status, 'leased', person.reason);
  const running = Object.values(fake.state().containers).find((c) => c.State.Status === 'running');
  assert.equal(running!.Image, 'e'.repeat(64), 'started from the rebuilt image');
  await manager.release(person);
});

test('a host that has not said it checks the image is never asked to start a person’s session (D-849)', async (t) => {
  const fake = createFakePodman();
  fake.update((state) => {
    state.images[Object.keys(state.images)[0]!]!.Labels = PERSON_DESKTOP;
  });
  const { manager } = await hostedManager(t, fake, { withhold: ['computer:person-desktop'] });
  fake.clearCalls();
  const refused = await manager.acquire('person-job', { botId: 'bot-1', person: true });
  assert.equal(refused.status, 'waiting_resource');
  assert.equal(refused.reason, 'person_desktop_update_required');
  assert.deepEqual(starts(fake), [], 'nothing reached the host');
  assert.equal((await manager.acquire('bot-job', { botId: 'bot-1' })).status, 'leased');
});

test('a worker that did not opt in answers computer calls with a definitive refusal', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'botroom-off-'));
  const workspace = join(root, 'scratch');
  mkdirSync(workspace);
  const sent: unknown[] = [];
  const agent = new WorkerAgent(
    {
      coordinatorUrl: 'http://127.0.0.1:9',
      name: 'off',
      stateDir: join(root, 'state'),
      workspaces: { scratch: workspace },
    },
    { send: (message) => sent.push(message) },
  );
  t.after(() => agent.close());
  assert.equal((await agent.inventory()).capabilities.includes('computer:host'), false);
  await agent.handleMessage(
    standIn<ReceivedMessage>({
      type: 'computer',
      id: 'call-1',
      op: 'create',
      timeoutMs: 1000,
      args: { workspace: WS },
    }),
  );
  assert.deepEqual(sent, [
    {
      type: 'computer_result',
      id: 'call-1',
      ok: false,
      error: 'computer_host_disabled',
      definitive: true,
    },
  ]);
});

test('older pasta without --map-guest-addr falls back to plain pasta and joins probe options with a colon', () => {
  assert.equal(
    detectIsolatedNetwork(() => 'Usage: pasta [OPTION]... --map-guest-addr ADDR'),
    ISOLATED_NETWORK,
  );
  assert.equal(
    detectIsolatedNetwork(() => 'Usage: pasta [OPTION]... --netns [PATH|NAME]'),
    FALLBACK_ISOLATED_NETWORK,
  );
  assert.equal(
    detectIsolatedNetwork(() => null),
    ISOLATED_NETWORK,
  );
  assert.equal(
    pastaNetworkWith(ISOLATED_NETWORK, '-a,198.18.0.2'),
    'pasta:--map-guest-addr,none,-a,198.18.0.2',
  );
  assert.equal(pastaNetworkWith(FALLBACK_ISOLATED_NETWORK, '-a,198.18.0.2'), 'pasta:-a,198.18.0.2');
});

test('ComputerEgress logs underlying Podman stderr before returning egress_unavailable', async (t) => {
  const { ComputerEgress } = await import('../../workers/computer-egress.ts');
  const root = mkdtempSync(join(tmpdir(), 'botroom-egress-log-'));
  const fake = createFakePodman();
  const logged: string[] = [];
  const computers = new ComputerHost(
    validateComputerHost({
      enabled: true,
      podman: fake.path,
      egress: { enabled: true },
    })!,
    {
      stateDir: join(root, 'state'),
      log: { error: (line) => logged.push(line) },
    },
  );
  t.after(() => computers.close());
  const originalRun = computers.run.bind(computers);
  computers.run = async (args, options) => {
    if (args[0] === 'network' && args[1] === 'create') {
      return {
        code: 125,
        stdout: Buffer.alloc(0),
        stderr: 'Error: simulated network create failure\n',
        overflow: false,
        timedOut: false,
      };
    }
    return originalRun(args, options);
  };
  const engine = new ComputerEgress(computers, WS, 'a'.repeat(32));
  await assert.rejects(() => engine.ensure([], Date.now() + 10_000), {
    code: 'egress_unavailable',
  });
  assert.ok(
    logged.some(
      (line) =>
        line.includes('egress ensure failed') &&
        line.includes('podman network create exit 125') &&
        line.includes('simulated network create failure'),
    ),
    `expected egress diagnostic log, got: ${JSON.stringify(logged)}`,
  );
});
