import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ComputerHost, validateComputerHost } from '../../workers/computer-host.mjs';
import { WorkerHostProvider } from '../../server/computers/worker-host.ts';
import { ComputerManager } from '../../server/computers/manager.ts';
import { normalizePrivateRange } from '../../workers/protocol/computer-egress.ts';
import { PrivateRanges } from '../../server/computers/private-ranges.ts';
import { Cloud } from '../../server/computers/cloud.ts';
import { Store } from '../../server/store/store.ts';
import { Policy } from '../../server/policy/policy.ts';
import { createFakePodman } from '../support/fake-podman.ts';
import { fake as standIn } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { ComputerProvider, LeaseGrant } from '../../server/computers/index.ts';

type HostExecution = NonNullable<
  NonNullable<ConstructorParameters<typeof WorkerHostProvider>[0]>['execution']
>;
type Crossing = { id: string; kind: string; closed: boolean; bytesOut: unknown; bytesIn: unknown };
type Reply = { id: string; output: string; crossings: Crossing[]; denials: { host: string }[] };
type HostError = Error & {
  code: string;
  definitive?: boolean;
  crossings?: Crossing[];
  denials?: unknown;
};
type Token = {
  hash: string;
  kind: string;
  jobId: string;
  botId: string;
  expiresAt: number;
  range: { cidr: string; expiresAt: number } | null;
  given?: string[];
  publicWeb?: boolean;
};
type CallOptions = {
  labels?: Record<string, string | undefined>;
  home?: string | null;
  tokens: Token[];
  token?: string;
  browserToken?: string;
  grants?: unknown;
  egress?: string[];
  given?: string[];
  publicWeb?: boolean;
};
type Recording = ComputerProvider & { refreshError?: Error | null; failRefresh?: boolean };

const WS = 'workspace-1';
const HOME = 'a1'.repeat(16);
const labels = {
  botroomWorkspace: WS,
  botroomComputer: 'computer-op',
  botroomOperation: 'op',
  botroomRole: 'primary',
};
const secret = () => randomBytes(32).toString('base64url');
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const token = (value: string, kind: string, extra = {}) => ({
  hash: sha(value),
  jobId: 'job-1',
  kind,
  botId: 'bot-1',
  account: 'owner',
  expiresAt: Date.now() + 600_000,
  range: null,
  ...extra,
});

function host(t: Pick<TestContext, 'after'>, fake = createFakePodman()) {
  const stateDir = mkdtempSync(join(tmpdir(), 'botroom-token-test-'));
  const computers = new ComputerHost(
    validateComputerHost({ enabled: true, podman: fake.path, egress: { enabled: true } })!,
    { stateDir },
  );
  t.after(() => computers.close());
  const call = <R = Reply>(op: string, args: Record<string, unknown> = {}) =>
    computers.handle({ op, timeoutMs: 20_000, args: { workspace: WS, ...args } }) as Promise<R>;
  const directory = fake.volumeDir(`botroom-egress-state-${WS}-${HOME}`);
  return { fake, call, directory, stateDir, computers };
}

const command = secret(),
  browser = secret();
const tokens = [token(command, 'command'), token(browser, 'browser')];
let primary: Promise<ReturnType<typeof host> & { info: Reply }> | undefined;
after(async () => {
  if (primary) (await primary).computers.close();
});
function sharedComputer() {
  primary ??= (async () => {
    const built = host({ after() {} });
    const info = await built.call('create', {
      operationId: 'op',
      labels,
      timeoutMs: 60_000,
      checkpointId: null,
      home: HOME,
      egress: ['example.com', '*.cdn.test'],
      tokens,
      grants: { 'example.com': 'cap_read' },
      browserToken: browser,
    });
    return { ...built, info };
  })();
  return primary;
}

function everyFile(directory: string) {
  const out: { path: string; text: string }[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) out.push(...everyFile(path));
    else out.push({ path, text: readFileSync(path, 'utf8') });
  }
  return out;
}

test('Rung 11: the worker writes only token hashes beside the allowlist, and only a shell step carries its token, in that exec’s environment', async () => {
  const { fake, call, directory, stateDir, info } = await sharedComputer();

  const written = JSON.parse(readFileSync(join(directory, 'tokens.json'), 'utf8'));
  assert.equal(statSync(join(directory, 'tokens.json')).mode & 0o777, 0o600);
  assert.deepEqual(
    written.tokens.map((entry: { kind: string; hash: string; hosts: unknown }) => [
      entry.kind,
      entry.hash,
      entry.hosts,
    ]),
    [
      [
        'command',
        sha(command),
        [
          { host: '*.cdn.test', capabilityId: null },
          { host: 'example.com', capabilityId: 'cap_read' },
        ],
      ],
      [
        'browser',
        sha(browser),
        [
          { host: '*.cdn.test', capabilityId: null },
          { host: 'example.com', capabilityId: 'cap_read' },
        ],
      ],
    ],
  );
  const forwarder = Object.values(fake.state().containers).find(
    (c) => c.Config.Labels.botroomEgressRole === 'forwarder',
  )!;
  const door = join(fake.tmpfsDir(forwarder.Id), 'egress-browser', 'browser.json');
  for (const file of [...everyFile(fake.directory), ...everyFile(stateDir)]) {
    assert.equal(file.text.includes(command), false, file.path);
    if (file.text.includes(browser)) assert.equal(file.path, door);
  }
  const bot = Object.values(fake.state().containers).find(
    (c) => c.Config.Labels.botroomWorkspace === WS && !c.Config.Labels.botroomEgressRole,
  )!;
  const address = bot.NetworkSettings.Networks[`botroom-egress-${WS}-${HOME}`]!.IPAddress;
  assert.deepEqual(JSON.parse(readFileSync(door, 'utf8')), { [address]: browser });
  assert.equal(statSync(door).mode & 0o777, 0o600);
  assert.ok(
    fake
      .calls()
      .some(
        (argv) =>
          argv[0] === 'run' &&
          argv.includes(`--name=botroom-egress-forwarder-${WS}-${HOME}`) &&
          argv.includes('--tmpfs=/egress-browser:rw,nosuid,nodev,noexec,size=1m,mode=0700'),
      ),
  );
  assert.ok(
    bot.Config.Env.includes(
      `HTTPS_PROXY=http://${forwarder.NetworkSettings.Networks[`botroom-egress-${WS}-${HOME}`]!.IPAddress}:3128`,
    ),
  );
  assert.equal(
    bot.Config.Env.some((entry) => entry.includes('@')),
    false,
  );

  fake.clearCalls();
  const shell = await call('act', {
    id: info.id,
    egress: ['example.com', '*.cdn.test'],
    tokens,
    grants: {},
    browserToken: browser,
    token: command,
    action: { type: 'shell', command: 'proxy-env' },
  });
  const seen = JSON.parse(shell.output);
  const url = seen.HTTPS_PROXY;
  assert.match(url, new RegExp(`^http://job:${command}@\\d+\\.\\d+\\.\\d+\\.\\d+:3128$`));
  assert.deepEqual(
    seen,
    Object.fromEntries(
      ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy'].map(
        (name) => [name, url],
      ),
    ),
  );
  const exec = fake.calls().find((argv) => argv[0] === 'exec' && argv.includes('timeout'))!;
  assert.ok(exec.includes('--env=HTTPS_PROXY') && exec.includes('--env=http_proxy'));
  assert.equal(
    fake
      .calls()
      .flat()
      .some((arg) => arg.includes(command) || arg.includes(browser)),
    false,
    'no secret is ever in a Podman argv',
  );

  fake.clearCalls();
  await call('act', {
    id: info.id,
    egress: ['example.com', '*.cdn.test'],
    tokens,
    grants: {},
    browserToken: browser,
    token: command,
    action: { type: 'screenshot' },
  });
  assert.equal(
    fake
      .calls()
      .filter((argv) => argv[0] === 'exec')
      .flat()
      .some((arg) => /^--env=.*proxy/i.test(arg)),
    false,
    'a screenshot runs no program the bot chose',
  );

  await assert.rejects(
    call('act', {
      id: info.id,
      egress: ['example.com'],
      tokens: [{ ...tokens[0], hash: 'nope' }],
      action: { type: 'screenshot' },
    }),
    (error: HostError) => error.code === 'invalid_egress_tokens' && error.definitive === true,
  );
  await assert.rejects(
    call('act', {
      id: info.id,
      egress: ['example.com'],
      tokens: [{ ...tokens[0], hash: [tokens[0]!.hash] }],
      action: { type: 'screenshot' },
    }),
    (error: HostError) => error.code === 'invalid_egress_tokens',
  );
  await assert.rejects(
    call('act', {
      id: info.id,
      egress: ['example.com'],
      tokens,
      browserToken: secret(),
      action: { type: 'screenshot' },
    }),
    (error: HostError) => error.code === 'invalid_egress_tokens',
    'a browser token that is not one of the live ones',
  );
});

test('Rung 11: crossings come back beside a result, one per tunnel; a failed call leaves them for the next', async () => {
  const { fake, call, directory, info } = await sharedComputer();
  const log = join(directory, 'crossings.jsonl');
  const line = (value: object) =>
    JSON.stringify({
      decision: 'allowed',
      jobId: 'job-1',
      kind: 'command',
      capabilityId: 'cap_read',
      host: 'example.com',
      range: null,
      ...value,
    });
  const one = '11111111-1111-4111-8111-111111111111',
    two = '22222222-2222-4222-8222-222222222222',
    zero = '0b5e2a4c-1d3f-4a6b-8c9d-0e1f2a3b4c5d';
  writeFileSync(
    log,
    [
      line({ id: one, event: 'open', at: 5 }),
      line({ id: two, event: 'open', at: 6 }),
      line({ id: one, event: 'close', at: 9, bytesOut: 40, bytesIn: 900 }),
      line({ id: zero, event: 'open', capabilityId: null, at: 1 }),
      line({ id: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'], event: 'open', at: 1 }),
      'not json',
    ].join('\n') + '\n',
  );
  const shot = await call('act', {
    id: info.id,
    egress: ['example.com'],
    action: { type: 'screenshot' },
  });
  assert.deepEqual(shot.crossings, [
    {
      id: one,
      jobId: 'job-1',
      kind: 'command',
      capabilityId: 'cap_read',
      host: 'example.com',
      range: null,
      openedAt: 5,
      closed: true,
      bytesOut: 40,
      bytesIn: 900,
    },
    {
      id: two,
      jobId: 'job-1',
      kind: 'command',
      capabilityId: 'cap_read',
      host: 'example.com',
      range: null,
      openedAt: 6,
      closed: false,
      bytesOut: null,
      bytesIn: null,
    },
    {
      id: zero,
      jobId: 'job-1',
      kind: 'command',
      capabilityId: null,
      host: 'example.com',
      range: null,
      openedAt: 1,
      closed: false,
      bytesOut: null,
      bytesIn: null,
    },
  ]);
  assert.equal(existsSync(log), false);

  writeFileSync(log, line({ id: two, event: 'close', at: 12, bytesOut: 1, bytesIn: 2 }) + '\n');
  fake.update((state) => {
    state.fail.exec = 'exec failed';
  });
  await assert.rejects(
    call('act', { id: info.id, egress: ['example.com'], action: { type: 'screenshot' } }),
    (error: HostError) => error.crossings === undefined,
  );
  assert.equal(existsSync(log), true, 'kept for the next call');
  fake.update((state) => {
    state.fail = {};
  });
  const next = await call('act', {
    id: info.id,
    egress: ['example.com'],
    action: { type: 'screenshot' },
  });
  assert.deepEqual(
    next.crossings.map((entry) => [entry.id, entry.closed, entry.bytesOut, entry.bytesIn]),
    [[two, true, 1, 2]],
  );
});

test('Rung 11: a failed proxy start reads the unread crossings and refusals before it removes the proxy, and keeps a log it cannot read', async (t) => {
  const line = (value: object) =>
    JSON.stringify({
      decision: 'allowed',
      jobId: 'job-1',
      kind: 'browser',
      capabilityId: null,
      host: 'example.com',
      range: null,
      ...value,
    });
  const tunnel = '33333333-3333-4333-8333-333333333333';
  const unread = (directory: string) => {
    writeFileSync(
      join(directory, 'crossings.jsonl'),
      line({ id: tunnel, event: 'open', at: 7 }) + '\n',
    );
    writeFileSync(
      join(directory, 'denials.jsonl'),
      JSON.stringify({ at: 8, host: 'accounts.google.com', reason: 'not_allowed' }) + '\n',
    );
  };
  const create = {
    operationId: 'op',
    labels,
    timeoutMs: 60_000,
    checkpointId: null,
    home: HOME,
    egress: ['example.com'],
  };

  const first = host(t);
  await first.call('create', create);
  unread(first.directory);
  first.fake.update((state) => {
    for (const container of Object.values(state.containers))
      if (container.Config.Labels.botroomEgressRole !== 'proxy')
        delete state.containers[container.Id];
    state.failRunImage = Object.values(state.images).find(
      (image) => image.Labels.botroomEgressImage,
    )!.RepoTags[0];
  });
  await assert.rejects(
    first.call('create', {
      ...create,
      operationId: 'op2',
      labels: { ...labels, botroomOperation: 'op2' },
    }),
    (error: HostError) => {
      assert.equal(error.code, 'egress_unavailable');
      assert.deepEqual(
        error.crossings!.map((entry) => [entry.id, entry.kind, entry.closed]),
        [[tunnel, 'browser', false]],
      );
      assert.deepEqual(error.denials, [
        { host: 'accounts.google.com', reason: 'not_allowed', at: 8 },
      ]);
      return true;
    },
  );
  assert.equal(existsSync(first.directory), false, 'the volume goes once its log is read');

  const second = first;
  second.fake.update((state) => {
    delete state.failRunImage;
  });
  await second.call('create', {
    ...create,
    operationId: 'op-second',
    labels: { ...labels, botroomOperation: 'op-second' },
  });
  unread(second.directory);
  second.fake.update((state) => {
    for (const container of Object.values(state.containers))
      if (container.Config.Labels.botroomEgressRole !== 'proxy')
        delete state.containers[container.Id];
    state.fail.control = 'exec failed';
  });
  await assert.rejects(
    second.call('create', {
      ...create,
      operationId: 'op4',
      labels: { ...labels, botroomOperation: 'op4' },
    }),
    (error: HostError) => error.code === 'egress_unavailable' && error.crossings === undefined,
  );
  assert.equal(
    existsSync(join(second.directory, 'crossings.jsonl')),
    true,
    'nothing is deleted unread',
  );
  second.fake.update((state) => {
    state.fail = {};
  });
  const shot = await second.call('create', {
    ...create,
    operationId: 'op3',
    labels: { ...labels, botroomOperation: 'op3' },
  });
  assert.deepEqual(
    shot.crossings.map((entry) => entry.id),
    [tunnel],
  );
  assert.deepEqual(
    shot.denials.map((entry) => entry.host),
    ['accounts.google.com'],
  );
});

test('Rung 11: a refresh rewrites the allowlist and tokens of a running computer and touches nothing in it', async () => {
  const { fake, call, directory, info } = await sharedComputer();
  fake.clearCalls();
  assert.deepEqual(
    await call('egress', {
      id: info.id,
      egress: ['example.com'],
      tokens: [tokens[1]],
      browserToken: browser,
    }),
    { refreshed: true },
  );
  assert.deepEqual(JSON.parse(readFileSync(join(directory, 'allowlist.json'), 'utf8')), {
    hosts: ['example.com'],
  });
  assert.deepEqual(
    JSON.parse(readFileSync(join(directory, 'tokens.json'), 'utf8')).tokens.map(
      (entry: { kind: string }) => entry.kind,
    ),
    ['browser'],
  );
  assert.equal(
    fake.calls().some((argv) => argv[0] === 'exec' && argv.includes(info.id)),
    false,
  );
  assert.ok(
    fake
      .calls()
      .some(
        (argv) =>
          argv[0] === 'exec' &&
          argv.includes('/opt/botroom-egress/control.cjs') &&
          argv.at(-1) === 'put',
      ),
  );
});

test('Rung 11: the coordinator writes one ledger row per tunnel, with its job, grant and bytes, and an open then a close is one row', () => {
  const store = new Store(':memory:');
  const policy = new Policy(store);
  const bot = store.createBot({
    name: 'B',
    instructions: 'B',
    provider: 'fixture',
    model: 'fixture',
  });
  const capability = policy.grantCapability({
    account: 'owner',
    botId: bot.id,
    sink: 'net.read',
    scope: { hosts: ['example.com'], methods: ['GET', 'HEAD'] },
    dataClass: 'public',
    expiresAt: null,
    createdBy: 'owner',
  });
  const tunnel = '11111111-1111-4111-8111-111111111111';
  const base = {
    tunnelId: tunnel,
    jobId: 'cloud-job',
    workerId: 'worker',
    botId: bot.id,
    chatId: null,
    host: 'example.com',
    capabilityId: capability.id,
    reason: 'command',
    openedAt: 1000,
  };
  policy.recordCrossings([{ ...base, closed: false, bytesOut: null, bytesIn: null }]);
  policy.recordCrossings([{ ...base, closed: true, bytesOut: 40, bytesIn: 900 }]);
  policy.recordCrossings([
    {
      ...base,
      tunnelId: '22222222-2222-4222-8222-222222222222',
      host: '192.168.1.20',
      capabilityId: null,
      reason: 'private range 192.168.1.0/24',
      closed: true,
      bytesOut: 1,
      bytesIn: 2,
    },
  ]);
  const rows = store.db
    .prepare(
      'SELECT jobId,host,decision,capabilityId,bytes,bytesOut,bytesIn,reason FROM egress_audit ORDER BY id',
    )
    .all()
    .map((row) => ({ ...row }));
  assert.deepEqual(rows, [
    {
      jobId: 'cloud-job',
      host: 'example.com',
      decision: 'allowed',
      capabilityId: capability.id,
      bytes: 940,
      bytesOut: 40,
      bytesIn: 900,
      reason: 'command',
    },
    {
      jobId: 'cloud-job',
      host: '192.168.1.20',
      decision: 'allowed',
      capabilityId: null,
      bytes: 3,
      bytesOut: 1,
      bytesIn: 2,
      reason: 'private range 192.168.1.0/24',
    },
  ]);
  assert.equal(policy.capabilitiesFor('owner', bot.id)[0]!.lastUsedAt, 1000);
  store.close();
});

test('Rung 11: a crossing the coordinator cannot record fails the call, and the manager fences and pauses the computer', async (t) => {
  const provider = new WorkerHostProvider({ execution: standIn<HostExecution>({}) });
  t.after(() => provider.close());
  const id = 'c'.repeat(64);
  const crossing = {
    id: '11111111-1111-4111-8111-111111111111',
    jobId: 'job-1',
    kind: 'command',
    capabilityId: null,
    host: 'example.com',
    range: null,
    openedAt: 1,
    closed: false,
  };
  provider.call = (async () => ({
    ok: true,
    crossings: [crossing],
  })) as unknown as WorkerHostProvider['call'];
  const seen: { scope: unknown; list: unknown }[] = [];
  provider.onEgressCrossings = (scope, list) => seen.push({ scope, list });
  assert.deepEqual(
    await provider.act(
      `worker/${id}`,
      { type: 'click', x: 1, y: 1 },
      { deadline: Date.now() + 30_000, egress: [], botId: 'bot-1', jobId: 'job-1' },
    ),
    { ok: true },
  );
  assert.deepEqual(seen, [
    {
      scope: { workerId: 'worker', botId: 'bot-1', jobId: 'job-1' },
      list: [{ ...crossing, bytesOut: null, bytesIn: null }],
    },
  ]);
  provider.onEgressCrossings = () => {
    throw new Error('disk full');
  };
  await assert.rejects(
    provider.act(
      `worker/${id}`,
      { type: 'click', x: 1, y: 1 },
      { deadline: Date.now() + 30_000, egress: [] },
    ),
    (error: HostError) => error.code === 'egress_audit_failed',
  );

  const db = new DatabaseSync(':memory:');
  const states = new Map<string, { id: string; hostId: string; state: string; labels: unknown }>();
  const fake = {
    configured: () => true,
    concurrency: 2,
    place: async () => ({ hostId: 'host', skipped: [] }),
    list: async () => [...states.values()],
    create: async (options: CallOptions) => {
      const info = { id: `host/${id}`, hostId: 'host', state: 'running', labels: options.labels };
      states.set(info.id, info);
      return info;
    },
    pause: async (key: string) => {
      states.get(key)!.state = 'paused';
    },
    inspect: async (key: string) => states.get(key),
    validate: async () => {},
    setTimeout: async () => {},
    act: async () => {
      throw new (await import('../../server/computers/manager.ts')).ComputerError(
        'egress_audit_failed',
      );
    },
  } as unknown as ComputerProvider;
  const manager = new ComputerManager({
    db,
    provider: fake,
    tickMs: 0,
    config: { enabled: true, budgetMinutes: 100 },
  });
  t.after(async () => {
    await manager.close();
    db.close();
  });
  const lease = (await manager.acquire('job-1', { botId: 'bot-1' })) as LeaseGrant;
  await assert.rejects(
    manager.act(lease, { type: 'screenshot' }),
    (error: HostError) => error.code === 'egress_audit_failed',
  );
  const status = manager.status();
  assert.equal(status.computers[0]!.state, 'paused');
  assert.deepEqual(
    status.jobs.map((job) => [job.status, job.reason]),
    [['needs_review', 'egress_audit_failed']],
  );
});

function managerWith(
  t: TestContext,
  provider: ComputerProvider,
  extra: Partial<ConstructorParameters<typeof ComputerManager>[0]> = {},
) {
  const db = new DatabaseSync(':memory:');
  const manager = new ComputerManager({
    db,
    provider,
    tickMs: 0,
    config: { enabled: true, budgetMinutes: 100 },
    ...extra,
  });
  t.after(async () => {
    await manager.close().catch(() => {});
  });
  return { db, manager };
}
function recordingProvider() {
  const states = new Map<
      string,
      { id: string; hostId: string; state: string; labels: unknown; home: unknown }
    >(),
    calls: [string, CallOptions][] = [];
  const provider = {
    configured: () => true,
    concurrency: 4,
    place: async () => ({ hostId: 'host', skipped: [] }),
    list: async () => [...states.values()],
    create: async (options: CallOptions) => {
      calls.push(['create', options]);
      const info = {
        id: `host/${String(states.size).padStart(64, 'c')}`,
        hostId: 'host',
        state: 'running',
        labels: options.labels,
        home: options.home,
      };
      states.set(info.id, info);
      return info;
    },
    resume: async (key: string, options: CallOptions) => {
      calls.push(['resume', options]);
      states.get(key)!.state = 'running';
      return states.get(key);
    },
    act: async (key: string, action: unknown, options: CallOptions) => {
      calls.push(['act', options]);
      return { ok: true };
    },
    refreshEgress: async (key: string, options: CallOptions) => {
      calls.push(['refresh', options]);
      if (provider.refreshError) throw provider.refreshError;
      if (provider.failRefresh) throw new Error('unreachable');
      return { refreshed: true };
    },
    pause: async (key: string) => {
      states.get(key)!.state = 'paused';
    },
    inspect: async (key: string) => states.get(key),
    validate: async () => {},
    setTimeout: async () => {},
  } as unknown as Recording;
  return { provider, calls, states };
}

test('Rung 11: a lease mints two tokens that expire with it; every call carries the bot’s live hashes and its own secrets only', async (t) => {
  const { provider, calls } = recordingProvider();
  const { manager } = managerWith(t, provider, {
    egressFor: () => ['example.com'],
    egressGrants: () => ({ 'example.com': 'cap_read' }),
  });
  const lease = (await manager.acquire('job-1', { botId: 'bot-1' })) as LeaseGrant;
  const [, created] = calls.find(([op]) => op === 'create')!;
  assert.equal(created.tokens.length, 2);
  assert.deepEqual(
    created.tokens.map((entry) => [entry.kind, entry.jobId, entry.botId, entry.expiresAt]),
    [
      ['command', 'job-1', 'bot-1', lease.deadline],
      ['browser', 'job-1', 'bot-1', lease.deadline],
    ],
  );
  assert.equal(created.tokens[0]!.hash, sha(created.token!));
  assert.equal(created.tokens[1]!.hash, sha(created.browserToken!));
  assert.deepEqual(created.grants, { 'example.com': 'cap_read' });
  assert.equal(
    JSON.stringify(manager.data).includes(created.token!),
    false,
    'the saved state holds hashes, never a secret',
  );

  await manager.act(lease, { type: 'shell', command: 'true' });
  const [, acted] = calls.find(([op]) => op === 'act')!;
  assert.equal(acted.token, created.token, 'the same lease keeps its tokens');

  await manager.release(lease);
  const next = (await manager.acquire('job-2', { botId: 'bot-1' })) as LeaseGrant;
  const [, resumed] = calls.find(([op]) => op === 'resume')!;
  assert.deepEqual(
    resumed.tokens.map((entry) => entry.jobId),
    ['job-2', 'job-2'],
  );
  assert.notEqual(resumed.token, created.token);

  const restarted = new ComputerManager({
    db: manager.db,
    provider,
    tickMs: 0,
    config: { enabled: true, budgetMinutes: 100 },
  });
  restarted.reconciled = true;
  await restarted.act(next, { type: 'screenshot' });
  const [, after] = calls.filter(([op]) => op === 'act').at(-1)!;
  assert.notEqual(after.token, resumed.token);
  assert.deepEqual(
    after.tokens.map((entry) => entry.hash),
    [sha(after.token!), sha(after.browserToken!)],
  );
  await restarted.close();
});

test('Rung 11: a policy change is pushed to every leased computer, and one that cannot take it is paused', async (t) => {
  const { provider, calls } = recordingProvider();
  let hosts = ['example.com', 'revoked.test'];
  const { manager } = managerWith(t, provider, { egressFor: () => hosts });
  const lease = (await manager.acquire('job-1', { botId: 'bot-1' })) as LeaseGrant;
  hosts = ['example.com'];
  assert.deepEqual(await manager.refreshEgress(), { refreshed: 1, paused: 0, unsupported: 0 });
  const [, refresh] = calls.find(([op]) => op === 'refresh')!;
  assert.deepEqual(refresh.egress, ['example.com']);
  assert.equal(refresh.tokens.length, 2);
  provider.refreshError = Object.assign(new Error('invalid_computer_request'), {
    code: 'invalid_computer_request',
    definitive: true,
  });
  assert.deepEqual(await manager.refreshEgress(), { refreshed: 0, paused: 0, unsupported: 1 });
  assert.equal(manager.status().computers[0]!.state, 'running');
  provider.refreshError = null;
  provider.failRefresh = true;
  assert.deepEqual(await manager.refreshEgress(), { refreshed: 0, paused: 1, unsupported: 0 });
  assert.equal(manager.status().computers[0]!.state, 'paused');
  await assert.rejects(
    manager.act(lease, { type: 'screenshot' }),
    (error: HostError) => error.code === 'stale_lease',
  );
});

test('Rung 11: a bot’s one private range is a private /16 or narrower, ends by itself, and rides only on that bot’s tokens', async (t) => {
  assert.equal(normalizePrivateRange('192.168.1.7/24'), '192.168.1.0/24');
  assert.equal(normalizePrivateRange('100.101.102.103/32'), '100.101.102.103/32');
  assert.equal(normalizePrivateRange('172.20.0.0/16'), '172.20.0.0/16');
  for (const bad of [
    '0.0.0.0/0',
    '10.0.0.0/8',
    '192.168.0.0/15',
    '127.0.0.0/16',
    '169.254.169.254/32',
    '8.8.8.0/24',
    '224.0.0.0/24',
    '192.168.1.0',
    'nas.local/24',
    '192.168.01.0/24',
  ]) {
    assert.throws(
      () => normalizePrivateRange(bad),
      (error: HostError) => error.code === 'invalid_private_range',
      bad,
    );
  }

  let now = 1_000_000;
  const ranges = new PrivateRanges(new DatabaseSync(':memory:'), { now: () => now });
  assert.throws(
    () =>
      ranges.set({
        botId: 'a',
        cidr: '192.168.1.0/24',
        reason: '',
        expiresAt: now + 1000,
        account: 'owner',
      }),
    /why/,
  );
  assert.throws(
    () =>
      ranges.set({
        botId: 'a',
        cidr: '192.168.1.0/24',
        reason: 'NAS',
        expiresAt: now + 31 * 86_400_000,
        account: 'owner',
      }),
    /30 days/,
  );
  assert.deepEqual(
    ranges.set({
      botId: 'a',
      cidr: '192.168.1.9/24',
      reason: 'Back up the NAS',
      expiresAt: now + 60_000,
      account: 'owner',
    }),
    { cidr: '192.168.1.0/24', reason: 'Back up the NAS', expiresAt: now + 60_000 },
  );
  assert.equal(ranges.live('b'), null);
  now += 60_000;
  assert.equal(ranges.live('a'), null, 'it ends by itself');

  const { provider, calls } = recordingProvider();
  const live: Record<string, { cidr: string; reason: string; expiresAt: number }> = {
    a: { cidr: '192.168.1.0/24', reason: 'NAS', expiresAt: Date.now() + 60_000 },
  };
  const { manager } = managerWith(t, provider, {
    egressFor: () => [],
    privateRangeFor: (botId) => live[botId] ?? null,
  });
  await manager.acquire('job-a', { botId: 'a' });
  await manager.acquire('job-b', { botId: 'b' });
  const creates = calls.filter(([op]) => op === 'create').map(([, options]) => options);
  assert.deepEqual(
    creates[0]!.tokens.map((entry) => entry.range),
    [
      { cidr: '192.168.1.0/24', expiresAt: live.a!.expiresAt },
      { cidr: '192.168.1.0/24', expiresAt: live.a!.expiresAt },
    ],
  );
  assert.deepEqual(
    creates[1]!.tokens.map((entry) => entry.range),
    [null, null],
    'another bot’s tokens never carry it',
  );
  assert.deepEqual(
    creates[1]!.tokens.map((entry) => entry.jobId),
    ['job-b', 'job-b'],
    'each bot’s list holds only its own tokens',
  );
});

test('Rung 11: only the bot’s owner opens or closes its range; the details show it, and a change is pushed to running computers', async (t) => {
  const store = new Store(':memory:');
  const bot = store.createBot({
    name: 'B',
    instructions: 'B',
    provider: 'fixture',
    model: 'fixture',
  });
  const { provider, calls } = recordingProvider();
  const cloud = new Cloud(store, { provider, config: { enabled: true, budgetMinutes: 100 } });
  t.after(async () => {
    await cloud.close();
    store.close();
  });
  cloud.ownerOf = () => 'owner';
  const expiresAt = Date.now() + 86_400_000;
  await assert.rejects(
    cloud.setPrivateRange({
      botId: bot.id,
      account: 'account:friend',
      cidr: '192.168.1.0/24',
      reason: 'NAS',
      expiresAt,
    }),
    /owner/,
  );
  assert.deepEqual(
    await cloud.setPrivateRange({
      botId: bot.id,
      account: 'owner',
      cidr: '192.168.1.0/24',
      reason: 'NAS',
      expiresAt,
    }),
    { privateRange: { cidr: '192.168.1.0/24', reason: 'NAS', expiresAt } },
  );
  assert.deepEqual(cloud.botComputers('owner', [bot.id])[bot.id]!.privateRange, {
    cidr: '192.168.1.0/24',
    reason: 'NAS',
    expiresAt,
  });
  store.addChat('chat', bot.id, 'Chat');
  await cloud.acquire({ chatId: 'chat', requestId: 'r1', account: 'owner' });
  const refreshes = () => calls.filter(([op]) => op === 'refresh').length;
  const before = refreshes();
  await assert.rejects(
    cloud.setPrivateRange(
      standIn<Parameters<Cloud['setPrivateRange']>[0]>({
        botId: bot.id,
        account: 'account:friend',
        remove: true,
      }),
    ),
    /owner/,
  );
  assert.equal(refreshes(), before, 'another account pushes nothing to the running computer');
  assert.equal(cloud.botComputers('owner', [bot.id])[bot.id]!.privateRange!.cidr, '192.168.1.0/24');
  await cloud.setPrivateRange(
    standIn<Parameters<Cloud['setPrivateRange']>[0]>({
      botId: bot.id,
      account: 'owner',
      remove: true,
    }),
  );
  const [, refresh] = calls.filter(([op]) => op === 'refresh').at(-1)!;
  assert.deepEqual(
    refresh.tokens.map((entry) => entry.range),
    [null, null],
  );
  assert.equal(cloud.botComputers('owner', [bot.id])[bot.id]!.privateRange, null);
});

test('S99 / K1: the lease’s door hosts ride its browser token only, on a worker that binds them, and end with the lease', async (t) => {
  const { provider, calls } = recordingProvider();
  let open = ['listing.test'];
  provider.egressBoundary = () => ({ grantsOnly: true, browserDoor: true });
  const asked: unknown[] = [];
  const { manager } = managerWith(t, provider, {
    egressFor: () => ['example.com'],
    doorHostsFor: (ask) => {
      asked.push(ask);
      return open;
    },
  });
  const lease = (await manager.acquire('job-1', { botId: 'bot-1' })) as LeaseGrant;
  await manager.act(lease, { type: 'browse', op: 'open', url: 'https://listing.test/a' });
  const [, acted] = calls.filter(([op]) => op === 'act').at(-1)!;
  assert.deepEqual(
    acted.tokens.map((entry) => [entry.kind, entry.given]),
    [
      ['command', undefined],
      ['browser', ['listing.test']],
    ],
    'a command token carries no door host',
  );
  assert.deepEqual(acted.given, ['listing.test']);
  assert.deepEqual(
    asked.at(-1),
    { leaseId: lease.leaseId, jobId: 'job-1' },
    'the door is asked for by lease, so a new lease starts with none',
  );
  open = [];
  await manager.refreshEgress();
  const [, refreshed] = calls.filter(([op]) => op === 'refresh').at(-1)!;
  assert.deepEqual(refreshed.tokens.find((entry) => entry.kind === 'browser')!.given, []);
  provider.egressBoundary = () => ({ grantsOnly: true, browserDoor: false });
  open = ['listing.test'];
  await manager.act(lease, { type: 'screenshot' });
  assert.deepEqual(
    calls
      .filter(([op]) => op === 'act')
      .at(-1)![1]
      .tokens.find((entry) => entry.kind === 'browser')!.given,
    [],
  );
});

test('an owned computer sends public-web scope on both carriers and retains its explicit private range', async (t) => {
  const { provider, calls } = recordingProvider();
  provider.egressBoundary = () => ({ publicWeb: true });
  const range = { cidr: '10.0.0.0/24', expiresAt: Date.now() + 60_000 };
  const { manager } = managerWith(t, provider, { privateRangeFor: () => range });
  const lease = (await manager.acquire('owned-job', { botId: 'bot-1' })) as LeaseGrant;
  await manager.act(lease, { type: 'shell', command: 'curl https://shop.lovevery.com/account' });
  const options = calls.findLast((c) => c[0] === 'act')![1];
  assert.equal(options.publicWeb, true);
  assert.deepEqual(options.tokens.map((t) => t.kind).sort(), ['browser', 'command']);
  assert.ok(options.tokens.every((t) => t.publicWeb === true));
  assert.ok(options.tokens.every((t) => t.range!.cidr === range.cidr));
});
