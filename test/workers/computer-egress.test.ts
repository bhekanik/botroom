import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ComputerHost, validateComputerHost } from '../../workers/computer-host.mjs';
import { WorkerHostProvider } from '../../server/computers/worker-host.ts';
import { ComputerManager } from '../../server/computers/manager.ts';
import { normalizeTokens } from '../../workers/protocol/computer-egress.ts';
import {
  CONTROL_SCRIPT,
  DEFAULT_EGRESS_BASE,
  egressImage,
  FORWARDER_SCRIPT,
  PROXY_SCRIPT,
} from '../../workers/computer-egress.ts';
import { createFakePodman } from '../support/fake-podman.ts';
import { fake as standIn } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { ComputerHostSettings } from '../../workers/computer-host.mjs';
import type { ComputerProvider, LeaseGrant } from '../../server/computers/index.ts';

type FakePodman = ReturnType<typeof createFakePodman>;
type HostExecution = NonNullable<
  NonNullable<ConstructorParameters<typeof WorkerHostProvider>[0]>['execution']
>;
type Reply = { id: string; ok: boolean; url: string; error: string; denials?: unknown };
type HostError = Error & { code: string; definitive?: boolean; reason?: string };
type CallOptions = {
  egress?: string[];
  egressHome?: string;
  botId?: string | null;
  jobId?: string | null;
  labels?: Record<string, string | undefined>;
  home?: string | null;
};

const WS = 'workspace-1';
const HOME = 'a1'.repeat(16);
const OTHER_HOME = 'b2'.repeat(16);
const LOCAL = 'c'.repeat(64);
const labels = (operation = 'op') => ({
  botroomWorkspace: WS,
  botroomComputer: `computer-${operation}`,
  botroomOperation: operation,
  botroomRole: 'primary',
});

function host(
  t: Pick<TestContext, 'after'>,
  {
    enabled = true,
    fake = createFakePodman(),
    config = {},
    now,
  }: {
    enabled?: boolean;
    fake?: FakePodman;
    config?: ComputerHostSettings;
    now?: () => number;
  } = {},
) {
  const stateDir = mkdtempSync(join(tmpdir(), 'botroom-egress-test-'));
  const computerHost = validateComputerHost({
    enabled: true,
    podman: fake.path,
    ...config,
    egress: { enabled, ...config.egress },
  });
  delete config.egress;
  const computers = new ComputerHost(computerHost!, { stateDir, ...(now ? { now } : {}) });
  t.after(() => computers.close());
  const call = <R = Reply>(op: string, args: Record<string, unknown> = {}) =>
    computers.handle({ op, timeoutMs: 20_000, args: { workspace: WS, ...args } }) as Promise<R>;
  return { computers, fake, call, stateDir };
}

const stateOf = (fake: FakePodman, home = HOME) =>
  fake.volumeDir(`botroom-egress-state-${WS}-${home}`);

const createArgs = (home = HOME, egress = ['example.com']) => ({
  operationId: 'op',
  labels: labels(),
  timeoutMs: 60_000,
  checkpointId: null,
  home,
  egress,
});

let primary: Promise<ReturnType<typeof host> & { info: Reply }> | undefined;
after(async () => {
  if (primary) (await primary).computers.close();
});
async function sharedComputer() {
  primary ??= (async () => {
    const built = host({ after() {} });
    return {
      ...built,
      info: await built.call('create', createArgs(HOME, ['Example.COM', '*.allowed.test'])),
    };
  })();
  return primary;
}

test('flag on creates a per-home internal network, external proxy and dual-homed forwarder before the bot', async () => {
  const { fake, info } = await sharedComputer();
  const state = fake.state();
  const network = `botroom-egress-${WS}-${HOME}`;
  assert.equal(state.networks[network]!.internal, true);
  assert.ok(
    fake
      .calls()
      .find((argv) => argv[0] === 'network' && argv[1] === 'create')!
      .includes('--disable-dns'),
    'the internal network has no DNS server',
  );
  assert.deepEqual(state.networks[network]!.labels, {
    botroomEgress: `${WS}-${HOME}`,
    botroomEgressWorkspace: WS,
    botroomEgressHome: HOME,
    botroomEgressRole: 'network',
  });
  const runs = fake.calls().filter((argv) => argv[0] === 'run');
  assert.equal(runs.length, 3);
  const proxy = runs[0]!,
    forwarder = runs[1]!,
    bot = runs[2]!;
  assert.ok(proxy.includes('--network=podman'));
  assert.equal(
    proxy.some((arg) => arg === `--network=${network}`),
    false,
  );
  const { tag } = egressImage(DEFAULT_EGRESS_BASE);
  assert.deepEqual(proxy.slice(-2), [tag, '/opt/botroom-egress/proxy.cjs']);
  assert.ok(
    proxy.includes(`--volume=botroom-egress-state-${WS}-${HOME}:/egress:rw,nosuid,nodev,noexec`),
  );
  assert.deepEqual(forwarder.slice(-2), [tag, '/opt/botroom-egress/forwarder.cjs']);
  assert.ok(forwarder.includes('--network=podman') && forwarder.includes(`--network=${network}`));
  assert.ok(forwarder.some((arg) => arg.startsWith('--env=PROXY_TARGET=')));
  assert.ok(bot.includes(`--network=${network}`));
  assert.equal(bot.includes('--network=podman') || bot.includes('--network=host'), false);
  const forwarderIp = Object.values(state.containers).find(
    (c) => c.Config.Labels.botroomEgressRole === 'forwarder',
  )!.NetworkSettings.Networks[network]!.IPAddress;
  for (const name of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY'])
    assert.ok(bot.includes(`--env=${name}=http://${forwarderIp}:3128`));
  assert.ok(bot.includes('--env=NO_PROXY=127.0.0.1,localhost'));
  assert.ok(bot.includes(`--volume=botroom-home-${WS}-${HOME}:/home/botroom:rw,nosuid,nodev`));
  assert.ok(bot.includes('--cap-drop=ALL') && bot.includes('--security-opt=no-new-privileges'));
  assert.equal(state.containers[info.id]!.Config.Labels.botroomEgressHome, HOME);
  const allowlist = JSON.parse(readFileSync(join(stateOf(fake), 'allowlist.json'), 'utf8'));
  assert.deepEqual(allowlist, { hosts: ['*.allowed.test', 'example.com'] });
});

test('D-603: the proxy and forwarder run from an image this host builds from the pinned base; no host path or worker binary reaches them', async (t) => {
  const { fake, call, computers, stateDir } = host(t);
  assert.equal(await computers.probe(), true);
  const { tag, files } = egressImage(DEFAULT_EGRESS_BASE);
  const builds = () => fake.calls().filter((argv) => argv[0] === 'build');
  assert.equal(builds().length, 1);
  assert.ok(
    builds()[0]!.includes('--pull=never') && builds()[0]!.includes(`--tag=${tag}`),
    'never fetches anything itself',
  );
  const image = Object.values(fake.state().images).find((entry) => entry.RepoTags.includes(tag));
  assert.deepEqual(image!.files, {
    Containerfile: `FROM ${DEFAULT_EGRESS_BASE}\nCOPY proxy.cjs forwarder.cjs control.cjs /opt/botroom-egress/\nENTRYPOINT ["node"]\n`,
    'proxy.cjs': PROXY_SCRIPT,
    'forwarder.cjs': FORWARDER_SCRIPT,
    'control.cjs': CONTROL_SCRIPT,
  });
  assert.deepEqual(files, image!.files);
  assert.deepEqual(
    readdirSync(join(stateDir, 'computer-egress-image')),
    [],
    'the build context is removed',
  );
  assert.equal(await computers.probe(), true);
  assert.equal(builds().length, 1, 'built once, then found');

  await call('create', createArgs());
  const runs = fake
    .calls()
    .filter(
      (argv) =>
        argv[0] === 'run' && argv.some((arg) => arg.startsWith('--label=botroomEgressRole=')),
    );
  assert.equal(runs.length, 2);
  for (const argv of runs)
    assert.equal(
      argv.some(
        (arg) =>
          /^--volume=\//.test(arg) || arg.includes(process.execPath) || arg.includes(stateDir),
      ),
      false,
      argv.join(' '),
    );

  const bare = createFakePodman();
  bare.update((state) => {
    delete state.images['d'.repeat(64)];
  });
  assert.equal(await host(t, { fake: bare }).computers.probe(), false);
});

test('D-603: the allowlist and tokens reach the proxy only through podman exec; a refusal is read once, cleared and reported, and a drain cut off before it printed loses nothing', async () => {
  const {
    fake,
    call,
    info: { id },
  } = await sharedComputer();
  const puts = fake.calls().filter((argv) => argv[0] === 'exec' && argv.at(-1) === 'put');
  assert.ok(puts.length > 0);
  for (const argv of puts)
    assert.ok(
      argv.includes('--interactive') && !argv.some((arg) => arg.includes('example.com')),
      'the list goes on stdin',
    );
  const state = stateOf(fake);
  assert.deepEqual(readdirSync(state).sort(), ['allowlist.json', 'tokens.json']);
  writeFileSync(
    join(state, 'denials.jsonl.001700000000000-9.reading'),
    JSON.stringify({ at: 1, host: 'left.test', reason: 'not_allowed' }) + '\n',
  );
  writeFileSync(
    join(state, 'denials.jsonl'),
    [
      JSON.stringify({ at: 2, host: 'new.test', reason: 'not_allowed' }),
      JSON.stringify({ at: 3, host: '127.0.0.1', reason: 'malformed' }),
      'not json',
    ].join('\n') + '\n',
  );
  const result = await call('act', { id, egress: ['example.com'], action: { type: 'screenshot' } });
  assert.deepEqual(result.denials, [
    { host: 'left.test', reason: 'not_allowed', at: 1 },
    { host: 'new.test', reason: 'not_allowed', at: 2 },
    { host: '127.0.0.1', reason: 'malformed', at: 3 },
  ]);
  assert.deepEqual(
    readdirSync(state).sort(),
    ['allowlist.json', 'tokens.json'],
    'what was reported is gone',
  );
  const plain = await call('act', { id, egress: ['example.com'], action: { type: 'screenshot' } });
  assert.equal(plain.denials, undefined, 'nothing is attached when nothing was refused');
});

test('allowlist updates are normalized and reject wildcards, private hosts, credentials, ports, paths and over-cap lists', async () => {
  const {
    fake,
    call,
    info: { id },
  } = await sharedComputer();
  const file = join(stateOf(fake), 'allowlist.json');
  await call('act', {
    id,
    egress: ['Example.COM', '*.Example.COM', 'example.com'],
    action: { type: 'screenshot' },
  });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {
    hosts: ['*.example.com', 'example.com'],
  });
  const before = readFileSync(file, 'utf8');
  const invalid = [
    '*',
    'localhost',
    'nas.local',
    '*.metadata.google.internal',
    'door.localhost',
    '127.0.0.1',
    '192.168.1.1',
    'user@example.com',
    'example.com:443',
    'https://example.com',
    'example.com/path',
  ];
  for (const value of invalid) {
    await assert.rejects(
      call('act', { id, egress: [value], action: { type: 'screenshot' } }),
      (error: HostError) => error.code === 'invalid_egress' && error.definitive === true,
      value,
    );
    assert.equal(readFileSync(file, 'utf8'), before, value);
  }
  await assert.rejects(
    call('act', {
      id,
      egress: Array.from({ length: 21 }, (_, i) => `h${i}.example.com`),
      action: { type: 'screenshot' },
    }),
    (error: HostError) => error.code === 'too_many_hosts' && error.definitive === true,
  );
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.equal(fake.state().containers[id]!.State.Status, 'running');
});

test('network or proxy setup failure is definitive and no bot container starts', async (t) => {
  for (const failure of ['network', 'proxy']) {
    const fake = createFakePodman();
    if (failure === 'network')
      fake.update((state) => {
        state.fail.network = 'network unavailable';
      });
    else
      fake.update((state) => {
        state.failRunImage = egressImage(DEFAULT_EGRESS_BASE).tag;
      });
    const { call } = host(t, { fake });
    await assert.rejects(
      call('create', createArgs()),
      (error: HostError) => error.code === 'egress_unavailable' && error.definitive === true,
      failure,
    );
    assert.equal(
      fake
        .calls()
        .some((argv) => argv[0] === 'run' && argv.at(-1) === 'localhost/botroom-computer:latest'),
      false,
      failure,
    );
    assert.equal(
      Object.values(fake.state().containers).some((c) => !c.Config.Labels.botroomEgressRole),
      false,
      failure,
    );
  }
});

test('removeHome removes only that home’s proxy, forwarder, network and private files', async () => {
  const { fake, call } = await sharedComputer();
  await call('create', {
    ...createArgs(OTHER_HOME),
    operationId: 'other',
    labels: labels('other'),
  });
  assert.deepEqual(await call('removeHome', { home: OTHER_HOME }), { removed: 1 });
  const state = fake.state();
  assert.equal(state.networks[`botroom-egress-${WS}-${OTHER_HOME}`], undefined);
  assert.ok(state.networks[`botroom-egress-${WS}-${HOME}`]);
  const remaining = Object.values(state.containers);
  assert.equal(remaining.length, 3);
  assert.ok(
    remaining.every(
      (c) => c.Config.Labels.botroomEgressHome === HOME || c.Config.Labels.botroomHome === HOME,
    ),
  );
  assert.equal(state.volumes[`botroom-egress-state-${WS}-${OTHER_HOME}`], undefined);
  assert.equal(existsSync(stateOf(fake, OTHER_HOME)), false);
  assert.equal(readFileSync(join(stateOf(fake, HOME), 'allowlist.json'), 'utf8').length > 0, true);
});

test('host browse uses the live exact allowlist and denies a non-allowlisted redirect', async () => {
  const {
    fake,
    call,
    info: { id },
  } = await sharedComputer();
  fake.update((state) => {
    state.browse = { ok: true, value: { url: 'https://evil.test/', title: 'Redirected' } };
  });
  const result = await call('act', {
    id,
    egress: ['example.com'],
    action: { type: 'browse', op: 'open', url: 'https://example.com/' },
  });
  assert.deepEqual(result, {
    ok: false,
    op: 'open',
    error: 'browse_origin_denied',
    url: 'https://evil.test/',
  });
  const before = fake.calls().filter((argv) => argv[0] === 'exec' && argv.includes('sh')).length;
  assert.deepEqual(
    await call('act', {
      id,
      egress: ['example.com'],
      action: { type: 'browse', op: 'open', url: 'https://evil.test/' },
    }),
    { ok: false, op: 'open', error: 'browse_origin_denied' },
  );
  assert.equal(
    fake.calls().filter((argv) => argv[0] === 'exec' && argv.includes('sh')).length,
    before,
  );
});

test('provider browse checks and RPC use capabilities plus configured browse origins', async (t) => {
  const execution = standIn<HostExecution>({ workers: () => [] });
  const provider = new WorkerHostProvider({ execution, browseOrigins: ['configured.test'] });
  t.after(() => provider.close());
  const calls: { workerId: string; op: string; args: Record<string, unknown> }[] = [];
  provider.call = (async (workerId: string, op: string, args: Record<string, unknown>) => {
    calls.push({ workerId, op, args });
    return { ok: true, op: 'open', url: 'https://evil.test/', title: 'Redirected' };
  }) as unknown as WorkerHostProvider['call'];
  const result = await provider.act(
    `worker/${LOCAL}`,
    { type: 'browse', op: 'open', url: 'https://example.com/' },
    { deadline: Date.now() + 30_000, egress: ['example.com'] },
  );
  assert.deepEqual(result, {
    ok: false,
    op: 'open',
    error: 'browse_origin_denied',
    url: 'https://evil.test/',
  });
  assert.deepEqual(
    calls[0]!.args.egress,
    ['example.com', '*.configured.test', 'configured.test'],
    'granted hosts come first',
  );
  const before = calls.length;
  assert.deepEqual(
    await provider.act(
      `worker/${LOCAL}`,
      { type: 'browse', op: 'open', url: 'https://sub.example.com/' },
      { deadline: Date.now() + 30_000, egress: ['example.com'] },
    ),
    { ok: false, op: 'open', error: 'browse_origin_denied' },
  );
  assert.equal(calls.length, before, 'an exact capability does not allow a subdomain');
});

test('manager supplies live account/bot egress on create, resume and every action', async (t) => {
  const db = new DatabaseSync(':memory:');
  const states = new Map<
    string,
    { id: string; hostId: string; state: string; labels: unknown; home: unknown }
  >();
  const calls: [string, CallOptions][] = [],
    lookups: { botId: unknown; account: unknown }[] = [];
  const provider = {
    configured: () => true,
    concurrency: 2,
    place: async () => ({ hostId: 'host', skipped: [] }),
    list: async () => [...states.values()],
    create: async (options: CallOptions) => {
      calls.push(['create', options]);
      const info = {
        id: `host/${LOCAL}`,
        hostId: 'host',
        state: 'running',
        labels: options.labels,
        home: options.home,
      };
      states.set(info.id, info);
      return info;
    },
    resume: async (id: string, options: CallOptions) => {
      calls.push(['resume', options]);
      states.get(id)!.state = 'running';
      return states.get(id);
    },
    pause: async (id: string) => {
      states.get(id)!.state = 'paused';
    },
    inspect: async (id: string) => states.get(id),
    validate: async () => {},
    setTimeout: async () => {},
    act: async (id: string, action: unknown, options: CallOptions) => {
      calls.push(['act', options]);
      return { ok: true };
    },
  } as unknown as ComputerProvider;
  const manager = new ComputerManager({
    db,
    provider,
    tickMs: 0,
    config: { enabled: true, budgetMinutes: 100 },
    accountOf: (jobId: string) => `account:${jobId}`,
    egressFor: ({ botId, account }) => {
      lookups.push({ botId, account });
      return ['example.com'];
    },
  });
  t.after(async () => {
    await manager.close();
    db.close();
  });
  const first = await manager.acquire('job-one', { botId: 'bot-one' });
  assert.equal(first.status, 'leased');
  await manager.act(first as LeaseGrant, { type: 'screenshot' });
  await manager.release(first as LeaseGrant);
  const second = await manager.acquire('job-two', { botId: 'bot-one' });
  assert.equal(second.status, 'leased');
  assert.deepEqual(lookups, [
    { botId: 'bot-one', account: 'account:job-one' },
    { botId: 'bot-one', account: 'account:job-one' },
    { botId: 'bot-one', account: 'account:job-two' },
  ]);
  assert.deepEqual(calls.find(([op]) => op === 'create')![1].egress, ['example.com']);
  assert.match(calls.find(([op]) => op === 'create')![1].egressHome!, /^[0-9a-f]{32}$/);
  assert.deepEqual(calls.find(([op]) => op === 'act')![1].egress, ['example.com']);
  assert.deepEqual(calls.find(([op]) => op === 'resume')![1].egress, ['example.com']);
  await manager.act(second as LeaseGrant, { type: 'screenshot' });
  assert.deepEqual(
    calls.map(([op, { botId, jobId }]) => [op, botId, jobId]),
    [
      ['create', 'bot-one', 'job-one'],
      ['act', 'bot-one', 'job-one'],
      ['resume', 'bot-one', 'job-two'],
      ['act', 'bot-one', 'job-two'],
    ],
    'every call names the bot and the job its crossings belong to',
  );
});

test('worker owner alone controls the egress image, network and host cap', () => {
  const fake = createFakePodman();
  const config = validateComputerHost({
    enabled: true,
    podman: fake.path,
    egress: { enabled: true },
  });
  assert.deepEqual(config!.egress, {
    enabled: true,
    image: DEFAULT_EGRESS_BASE,
    externalNetwork: 'podman',
    maxHosts: 20,
  });
  assert.equal(
    validateComputerHost({ enabled: true, podman: fake.path, egress: { enabled: false } })!.egress,
    null,
  );
  for (const egress of [
    { enabled: true, extra: true },
    { enabled: true, image: 'BAD IMAGE' },
    { enabled: true, image: 'docker.io/library/node:24-alpine' },
    { enabled: true, externalNetwork: 'bad network' },
    { enabled: true, maxHosts: 21 },
  ]) {
    assert.throws(() => validateComputerHost({ enabled: true, podman: fake.path, egress }));
  }
});

test('a computer has an egress boundary only when its host runs the proxy, and it is grants-only without a browse origin', (t) => {
  const worker = (id: string, capabilities: string[]) => ({
    id,
    name: id,
    revoked: false,
    online: true,
    capabilities: ['computer:host'],
    inventory: { capabilities },
  });
  const workers = () => [
    worker('with', ['computer:host', 'egress:proxy']),
    worker('split', ['computer:host', 'egress:proxy', 'egress:browser-door']),
    worker('without', ['computer:host']),
  ];
  const provider = new WorkerHostProvider({ execution: standIn<HostExecution>({ workers }) });
  const origins = new WorkerHostProvider({
    execution: standIn<HostExecution>({ workers }),
    browseOrigins: ['configured.test'],
  });
  t.after(() => {
    provider.close();
    origins.close();
  });
  assert.deepEqual(provider.egressBoundary(`with/${LOCAL}`), {
    grantsOnly: true,
    browserDoor: false,
    publicBrowsing: false,
  });
  assert.deepEqual(
    provider.egressBoundary(`split/${LOCAL}`),
    { grantsOnly: true, browserDoor: true, publicBrowsing: false },
    'only a worker that says so binds a given host to the browser’s token',
  );
  assert.equal(provider.egressBoundary(`without/${LOCAL}`), null);
  assert.equal(provider.egressBoundary('not-an-id'), null);
  assert.deepEqual(origins.egressBoundary(`with/${LOCAL}`), {
    grantsOnly: false,
    browserDoor: false,
    publicBrowsing: false,
  });
});

test('S99 / K1: a given host is bound to the browser token only; a grant is bound to both', () => {
  const entry = (kind: string, extra = {}) => ({
    hash: kind.padEnd(64, '0').replace(/[^0-9a-f]/g, '0'),
    jobId: 'job-1',
    kind,
    botId: 'bot-1',
    account: 'owner',
    expiresAt: Date.now() + 60_000,
    ...extra,
  });
  const [command, browser] = normalizeTokens(
    [
      entry('command', { hash: 'a'.repeat(64) }),
      entry('browser', { hash: 'b'.repeat(64), given: ['listing.test'] }),
    ],
    ['granted.test'],
    { 'granted.test': 'cap_read' },
  );
  const hostsOf = (token: ReturnType<typeof normalizeTokens>[number] | undefined) =>
    token!.hosts.map((item) => [item.host, item.capabilityId]);
  assert.deepEqual(
    hostsOf(command),
    [['granted.test', 'cap_read']],
    'the shell reaches the grants and nothing else',
  );
  assert.deepEqual(
    hostsOf(browser),
    [
      ['granted.test', 'cap_read'],
      ['listing.test', null],
    ],
    'the browser reaches the grants and the given host',
  );
  const [, both] = normalizeTokens(
    [
      entry('command', { hash: 'a'.repeat(64) }),
      entry('browser', { hash: 'b'.repeat(64), given: ['granted.test'] }),
    ],
    ['granted.test'],
    { 'granted.test': 'cap_read' },
  );
  assert.deepEqual(hostsOf(both), [['granted.test', 'cap_read']]);
  for (const bad of [
    entry('command', { given: ['listing.test'] }),
    entry('browser', { given: ['*.listing.test'] }),
    entry('browser', { given: ['localhost'] }),
    entry('browser', { given: 'listing.test' }),
  ]) {
    assert.throws(() => normalizeTokens([bad], [], {}), { code: 'invalid_egress_tokens' });
  }
});

for (const [profile, mode] of [
  ['public', 'publicBrowsing'],
  ['general', 'publicWeb'],
] as [string, string][])
  test(`${profile} worker opens an unlisted page and accepts a public redirect, but refuses a private address`, async (t) => {
    const { fake, call } = host(t);
    const info = await call('create', {
      ...createArgs(HOME, []),
      labels: { ...labels(), ...(profile === 'public' ? { botroomProfile: profile } : {}) },
    });
    fake.update((state) => {
      state.browse = { ok: true, value: { url: 'https://redirect.test/', title: 'Public page' } };
    });
    const result = await call('act', {
      id: info.id,
      egress: [],
      [mode]: true,
      action: { type: 'browse', op: 'open', url: 'https://unlisted.test/' },
    });
    assert.equal(result.ok, true);
    assert.equal(result.url, 'https://redirect.test/');
    assert.equal(
      (
        await call('act', {
          id: info.id,
          egress: [],
          [mode]: true,
          action: { type: 'browse', op: 'open', url: 'https://10.0.0.1/' },
        })
      ).error,
      'browse_private_host_denied',
    );
  });

test('refreshEgress preserves live proxy and forwarder containers when a transient put fails', async (t) => {
  const { fake, call } = host(t);
  const info = await call('create', createArgs(HOME, ['example.com']));
  const before = Object.values(fake.state().containers)
    .filter((container) => container.Config.Labels.botroomEgressRole)
    .map((container) => container.Id)
    .sort();
  assert.equal(before.length, 2);
  fake.update((state) => {
    state.fail.control = 'exec failed';
  });
  await assert.rejects(call('egress', { id: info.id, egress: ['example.com'], egressHome: HOME }), {
    code: 'egress_unavailable',
  });
  const after = Object.values(fake.state().containers)
    .filter((container) => container.Config.Labels.botroomEgressRole)
    .map((container) => container.Id)
    .sort();
  assert.deepEqual(after, before);
});

test('worker restart sweep preserves live egress containers for a running computer while removing stopped orphans', async (t) => {
  const fake = createFakePodman();
  const first = host(t, { fake });
  const running = await first.call('create', createArgs(HOME, ['example.com']));
  const stopped = await first.call('create', {
    ...createArgs(OTHER_HOME, ['example.com']),
    operationId: 'other',
    labels: labels('other'),
  });
  await first.call('pause', { id: stopped.id });

  const liveBefore = Object.values(fake.state().containers)
    .filter(
      (container) =>
        container.Config.Labels.botroomEgressRole &&
        container.Config.Labels.botroomEgressHome === HOME,
    )
    .map((container) => container.Id)
    .sort();
  assert.equal(liveBefore.length, 2);

  fake.clearCalls();
  const restarted = host(t, { fake });
  assert.deepEqual(
    await restarted.call('egress', { id: running.id, egress: ['example.com'], egressHome: HOME }),
    { refreshed: true },
  );

  const liveAfter = Object.values(fake.state().containers)
    .filter(
      (container) =>
        container.Config.Labels.botroomEgressRole &&
        container.Config.Labels.botroomEgressHome === HOME,
    )
    .map((container) => container.Id)
    .sort();
  assert.deepEqual(liveAfter, liveBefore);
  assert.equal(
    Object.values(fake.state().containers).some(
      (container) =>
        container.Config.Labels.botroomEgressRole &&
        container.Config.Labels.botroomEgressHome === OTHER_HOME,
    ),
    false,
  );
  assert.equal(
    fake.calls().some((argv) => argv[0] === 'run'),
    false,
  );
  assert.equal(
    fake.calls().some((argv) => argv[0] === 'rm' && liveBefore.some((id) => argv.includes(id))),
    false,
  );
});

test('refreshEgress recreates a missing or wrong-IP forwarder on the running container pinned proxy IP', async (t) => {
  const fake = createFakePodman();
  const first = host(t, { fake });
  const info = await first.call('create', createArgs(HOME, ['example.com']));
  const network = `botroom-egress-${WS}-${HOME}`;
  const forwarderBefore = Object.values(fake.state().containers).find(
    (container) => container.Config.Labels.botroomEgressRole === 'forwarder',
  )!;
  const expectedIp = forwarderBefore.NetworkSettings.Networks[network]!.IPAddress;

  fake.update((state) => {
    delete state.containers[forwarderBefore.Id];
    state.seq += 15;
  });
  fake.clearCalls();
  assert.deepEqual(
    await first.call('egress', { id: info.id, egress: ['example.com'], egressHome: HOME }),
    { refreshed: true },
  );
  const healed = Object.values(fake.state().containers).find(
    (container) => container.Config.Labels.botroomEgressRole === 'forwarder',
  )!;
  assert.equal(healed.NetworkSettings.Networks[network]!.IPAddress, expectedIp);
  assert.ok(
    fake
      .calls()
      .some((argv) => argv[0] === 'run' && argv.includes(`--network=${network}:ip=${expectedIp}`)),
  );

  fake.update((state) => {
    state.containers[healed.Id]!.NetworkSettings.Networks[network]!.IPAddress = '10.89.99.99';
    state.seq += 15;
  });
  const restarted = host(t, { fake });
  assert.deepEqual(
    await restarted.call('egress', { id: info.id, egress: ['example.com'], egressHome: HOME }),
    { refreshed: true },
  );
  const afterRestart = Object.values(fake.state().containers).find(
    (container) => container.Config.Labels.botroomEgressRole === 'forwarder',
  )!;
  assert.equal(afterRestart.NetworkSettings.Networks[network]!.IPAddress, expectedIp);
});

test('non-recoverable forwarder IP or network mismatch with recreate false never creates or discards egress containers', async (t) => {
  const fake = createFakePodman();
  const current = host(t, { fake });
  const info = await current.call('create', createArgs(HOME, ['example.com']));
  const network = `botroom-egress-${WS}-${HOME}`;
  const egressBefore = Object.values(fake.state().containers)
    .filter((container) => container.Config.Labels.botroomEgressRole)
    .map((container) => container.Id)
    .sort();
  fake.update((state) => {
    const forwarder = Object.values(state.containers).find(
      (container) => container.Config.Labels.botroomEgressRole === 'forwarder',
    )!;
    forwarder.NetworkSettings.Networks[network]!.IPAddress = '10.89.88.88';
  });

  fake.clearCalls();
  for (let attempt = 0; attempt < 3; attempt++) {
    await assert.rejects(
      current.call('egress', { id: info.id, egress: ['example.com'], egressHome: HOME }),
      (error: HostError) =>
        error.code === 'egress_unavailable' &&
        error.definitive === true &&
        error.reason === 'egress_route_mismatch',
    );
  }
  const egressAfter = Object.values(fake.state().containers)
    .filter((container) => container.Config.Labels.botroomEgressRole)
    .map((container) => container.Id)
    .sort();
  assert.deepEqual(egressAfter, egressBefore);
  assert.equal(
    fake.calls().some((argv) => argv[0] === 'run' || argv[0] === 'rm'),
    false,
  );
  assert.equal(
    fake.calls().some((argv) => argv[0] === 'exec' && argv.at(-1) === 'put'),
    false,
  );

  const plainFake = createFakePodman();
  const withoutEgress = host(t, { enabled: false, fake: plainFake });
  const legacy = await withoutEgress.call('create', {
    ...createArgs(OTHER_HOME, []),
    operationId: 'legacy',
    labels: labels('legacy'),
  });
  plainFake.clearCalls();
  const withEgress = host(t, { enabled: true, fake: plainFake });
  await assert.rejects(
    withEgress.call('egress', { id: legacy.id, egress: ['example.com'], egressHome: OTHER_HOME }),
    (error: HostError) =>
      error.code === 'egress_unavailable' &&
      error.definitive === true &&
      error.reason === 'egress_route_mismatch',
  );
  assert.equal(
    plainFake
      .calls()
      .some(
        (argv) =>
          argv[0] === 'run' || argv[0] === 'rm' || (argv[0] === 'network' && argv[1] === 'create'),
      ),
    false,
  );
});

test('stuck removing forwarder enters cooldown without tight-looping podman rm or run, and recovers once cleared', async (t) => {
  let clock = 1_700_000_000_000;
  const fake = createFakePodman();
  const current = host(t, { fake, now: () => clock });
  const info = await current.call('create', createArgs(HOME, ['example.com']));
  const network = `botroom-egress-${WS}-${HOME}`;
  const proxyBefore = Object.values(fake.state().containers).find(
    (container) => container.Config.Labels.botroomEgressRole === 'proxy',
  )!;
  const forwarderBefore = Object.values(fake.state().containers).find(
    (container) => container.Config.Labels.botroomEgressRole === 'forwarder',
  )!;
  const expectedIp = forwarderBefore.NetworkSettings.Networks[network]!.IPAddress;

  fake.update((state) => {
    state.containers[forwarderBefore.Id]!.State.Status = 'removing';
    state.stuckRemoving = [forwarderBefore.Id];
  });
  fake.clearCalls();

  await assert.rejects(
    current.call('egress', { id: info.id, egress: ['example.com'], egressHome: HOME }),
    (error: HostError) =>
      error.code === 'egress_unavailable' && error.reason === 'egress_container_removing',
  );
  assert.equal(fake.calls().filter((argv) => argv[0] === 'rm').length, 1);
  assert.ok(fake.state().containers[proxyBefore.Id]);

  fake.clearCalls();
  clock += 5_000;
  await assert.rejects(
    current.call('egress', { id: info.id, egress: ['example.com'], egressHome: HOME }),
    (error: HostError) =>
      error.code === 'egress_unavailable' && error.reason === 'egress_container_removing',
  );
  assert.equal(
    fake.calls().some((argv) => argv[0] === 'rm' || argv[0] === 'run'),
    false,
  );

  fake.update((state) => {
    state.stuckRemoving = [];
  });
  clock += 31_000;
  assert.deepEqual(
    await current.call('egress', { id: info.id, egress: ['example.com'], egressHome: HOME }),
    { refreshed: true },
  );
  const recovered = Object.values(fake.state().containers).find(
    (container) => container.Config.Labels.botroomEgressRole === 'forwarder',
  )!;
  assert.equal(recovered.NetworkSettings.Networks[network]!.IPAddress, expectedIp);
});

test('name-colliding removing forwarder hidden from ps backs off without spinning podman run', async (t) => {
  let clock = 1_700_000_000_000;
  const fake = createFakePodman();
  const current = host(t, { fake, now: () => clock });
  const info = await current.call('create', createArgs(HOME, ['example.com']));
  const forwarderBefore = Object.values(fake.state().containers).find(
    (container) => container.Config.Labels.botroomEgressRole === 'forwarder',
  )!;
  fake.update((state) => {
    state.containers[forwarderBefore.Id]!.State.Status = 'removing';
    state.stuckRemoving = [forwarderBefore.Id];
    state.hideFromPs = [forwarderBefore.Id];
  });
  fake.clearCalls();

  await assert.rejects(
    current.call('egress', { id: info.id, egress: ['example.com'], egressHome: HOME }),
    (error: HostError) =>
      error.code === 'egress_unavailable' && error.reason === 'egress_container_removing',
  );
  assert.equal(fake.calls().filter((argv) => argv[0] === 'run').length, 1);

  fake.clearCalls();
  clock += 5_000;
  await assert.rejects(
    current.call('egress', { id: info.id, egress: ['example.com'], egressHome: HOME }),
    (error: HostError) =>
      error.code === 'egress_unavailable' && error.reason === 'egress_container_removing',
  );
  assert.equal(
    fake.calls().some((argv) => argv[0] === 'run' || argv[0] === 'rm'),
    false,
  );
});
