import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../server/store/store.ts';
import { Cloud, computerNeeded } from '../../server/computers/cloud.ts';
import { ComputerHomeLabels } from '../../server/computers/home-labels.ts';
import { recoverContinuationSchema } from '../../server/work/continuation-schema.ts';
import { initializeWorkItems } from '../../server/work/work-item-schema.ts';
import type { TestContext } from 'node:test';
import type {
  ActResult,
  ComputerProvider,
  LeaseGrant,
  ProviderInfo,
} from '../../server/computers/index.ts';
import type { ProviderStartOptions } from '../../server/computers/provider.ts';

type CloudLease = LeaseGrant & { jobId: string };
type MemoryInfo = { id: string; state: string; labels?: ProviderStartOptions['labels'] };

function fixture(t: TestContext, allowedBots: string[] | null = null) {
  const store = new Store(':memory:');
  const bot = store.createBot({
    name: 'Cloud bot',
    instructions: 'Test',
    provider: 'test',
    model: 'test',
  });
  allowedBots ??= [bot.id];
  store.addChat('chat', bot.id, 'Cloud');
  store.addChat('other-chat', bot.id, 'Other');
  const states = new Map<string | null, MemoryInfo>();
  let captures = 0;
  const provider = {
    async list() {
      return [...states.values()];
    },
    async create({ labels }: ProviderStartOptions) {
      const info = { id: `vm-${states.size}`, state: 'running', labels };
      states.set(info.id, info);
      return info;
    },
    async inspect(id: string | null) {
      return states.get(id);
    },
    async validate() {},
    async setTimeout() {},
    async resume(id: string | null) {
      states.get(id)!.state = 'running';
      return states.get(id);
    },
    async pause(id: string | null) {
      states.get(id)!.state = 'paused';
    },
    async snapshot() {
      captures++;
      return { id: `snapshot-${captures}` };
    },
    async act() {
      return { ok: true };
    },
    startsPersonDesktop() {
      return true;
    },
  } as unknown as ComputerProvider;
  const cloud = new Cloud(store, {
    provider,
    config: { enabled: true, apiKey: 'test-only-not-real', budgetMinutes: 100, allowedBots },
  });
  t.after(async () => {
    await cloud.close();
    store.close();
  });
  return { cloud, store, bot, provider, captures: () => captures };
}

test('a home keeps private data labels across requests and service reconstruction, while a confirmed new home starts clean', async (t) => {
  const { cloud, store, provider } = fixture(t);
  const create = provider.create;
  provider.create = async (args) => ({ ...(await create(args)), freshHome: true }) as ProviderInfo;
  const first = store.beginRun('chat', 'first-label');
  const lease = (await cloud.acquire({ chatId: 'chat', requestId: 'computer' })) as CloudLease;
  const computer = cloud.manager.checkLease(lease),
    home = cloud.homeKey(computer);
  assert.equal(store.requestLabels(first!.rootRunId)!.confidentiality, 'public');
  assert.equal(cloud.homeLabels.read(home).confidentiality, 'public');
  store.markLabels(first!.rootRunId, { integrity: 'untrusted', confidentiality: 'private' });
  await cloud.act({ chatId: 'chat', jobId: lease.jobId, action: { type: 'screenshot' } });
  store.finishRun(first!.id, 'completed');
  cloud.homeLabels = new ComputerHomeLabels(store.db);
  const next = store.beginRun('chat', 'next-label');
  await cloud.acquire({ chatId: 'chat', requestId: 'computer' });
  assert.equal(store.requestLabels(next!.rootRunId)!.confidentiality, 'private');
  assert.equal(store.requestLabels(next!.rootRunId)!.integrity, 'untrusted');
  assert.equal(
    cloud.homeLabels.ensure(home, true).confidentiality,
    'private',
    'a repeated fresh claim never lowers a known label',
  );
  assert.equal(
    cloud.homeLabels.ensure('legacy-home').confidentiality,
    'private',
    'an unknown existing home fails closed',
  );
});

test('a person’s own lease and a bot’s cannot share: the bot cannot act on the person’s lease', async (t) => {
  const { cloud } = fixture(t, []);
  const lease = (await cloud.acquire({
    chatId: 'chat',
    requestId: 'manual',
    owner: true,
  })) as CloudLease;
  await assert.rejects(
    async () => cloud.act({ chatId: 'chat', jobId: lease.jobId, action: { type: 'screenshot' } }),
    /cannot share/,
  );
});

test('a person’s own session starts only on a provider that checks the desktop runs nothing from the bot’s home; the bot’s does (D-849)', async (t) => {
  const { cloud, provider } = fixture(t);
  delete provider.startsPersonDesktop;
  const created: ProviderStartOptions[] = [];
  const create = provider.create;
  provider.create = async (args) => {
    created.push(args);
    return create(args);
  };
  const manual = await cloud.acquire({ chatId: 'chat', requestId: 'manual', owner: true });
  assert.equal(manual.status, 'waiting_resource');
  assert.match(
    manual.reason!,
    /host needs an update before you can open the bot’s computer yourself/,
  );
  assert.deepEqual(created, [], 'nothing was started');
  const bot = (await cloud.acquire({ chatId: 'chat', requestId: 'bot' })) as CloudLease;
  assert.equal(bot.status, 'leased');
  assert.equal(created.length, 1);
  assert.equal(
    (created as ProviderStartOptions[])[0]!.person,
    undefined,
    'the bot’s start is not marked as a person’s',
  );
  await cloud.release({ chatId: 'chat', jobId: bot.jobId });
  provider.startsPersonDesktop = () => true;
  const resumed: (boolean | undefined)[] = [];
  const resume = provider.resume;
  provider.resume = async (id, options) => {
    resumed.push(options.person);
    return resume(id, options);
  };
  assert.equal(
    (await cloud.acquire({ chatId: 'chat', requestId: 'manual', owner: true })).status,
    'leased',
  );
  assert.deepEqual(resumed, [true]);
});

test('the owner’s session marks every step as the person’s; its shell needs a host that runs it without start files, and it has no browse step (D-843)', async (t) => {
  const { cloud, provider } = fixture(t);
  const sent: { type: unknown; person: boolean }[] = [];
  provider.act = async (_id, action, options) => {
    sent.push({ type: action.type, person: options.person === true });
    return action.type === 'shell'
      ? { exitCode: 0, output: 'person', truncatedAtBytes: 1 }
      : { ok: true };
  };
  const manual = (await cloud.acquire({
    chatId: 'chat',
    requestId: 'manual',
    owner: true,
  })) as CloudLease;
  await assert.rejects(
    async () =>
      cloud.act({
        chatId: 'chat',
        jobId: manual.jobId,
        owner: true,
        action: { type: 'shell', command: 'id' },
      }),
    /host needs an update/,
  );
  assert.deepEqual(sent, []);
  provider.runsPersonShell = () => true;
  assert.equal(
    (
      (await cloud.act({
        chatId: 'chat',
        jobId: manual.jobId,
        owner: true,
        action: { type: 'shell', command: 'id' },
      })) as ActResult
    ).exitCode,
    0,
  );
  assert.equal(
    (await cloud.act({
      chatId: 'chat',
      jobId: manual.jobId,
      owner: true,
      action: { type: 'click', x: 1, y: 1, button: 'left' },
    }))!.ok,
    true,
  );
  for (const action of [
    { type: 'browse', op: 'read' },
    { type: 'browse', op: 'secret_fill', target: 'css=#password', credential: 'github_bot' },
  ]) {
    await assert.rejects(
      async () => cloud.act({ chatId: 'chat', jobId: manual.jobId, owner: true, action }),
      /bot’s. Click and type/,
    );
  }
  assert.deepEqual(sent, [
    { type: 'shell', person: true },
    { type: 'click', person: true },
  ]);
  await cloud.release({ chatId: 'chat', jobId: manual.jobId, owner: true });
  const bot = (await cloud.acquire({ chatId: 'chat', requestId: 'bot' })) as CloudLease;
  await cloud.act({ chatId: 'chat', jobId: bot.jobId, action: { type: 'shell', command: 'id' } });
  assert.deepEqual(sent.at(-1), { type: 'shell', person: false });
});

test('only an owner attestation bound to the released generation can publish a baseline', async (t) => {
  const { cloud, captures } = fixture(t);
  const botLease = (await cloud.acquire({ chatId: 'chat', requestId: 'bot' })) as CloudLease;
  const attestation = { cloneSafe: true, identityFree: true, quiescent: true, sensitive: false };
  await assert.rejects(
    cloud.release({ chatId: 'chat', jobId: botLease.jobId, attestation }),
    /owner checkpoint/,
  );
  assert.equal(captures(), 0);
  const released = (await cloud.release({
    chatId: 'chat',
    jobId: botLease.jobId,
    owner: true,
    attestation,
  })) as Extract<Awaited<ReturnType<Cloud['release']>>, { checkpoint: unknown }>;
  assert.equal(released.checkpoint!.state, 'committed');
  assert.equal(captures(), 1);
  assert.equal(cloud.manager.status().checkpoints[0]!.generation, botLease.generation);
  assert.equal(
    (cloud.db.prepare('SELECT used FROM cloud_checkpoint_approvals').get() as { used: number })
      .used,
    1,
  );
});

test('a * in BOTROOM_CLOUD_BOTS admits no bot; a bot is admitted by its owner or by being listed (D-548)', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { cloud, store, bot } = fixture(t, ['*']);
  await assert.rejects(cloud.acquire({ chatId: 'chat', requestId: 'wildcard' }), /not authorized/);
  const named = new Cloud(store, { config: { enabled: false, allowedBots: ['*', bot.id] } });
  t.after(() => named.close());
  assert.deepEqual(named.allowedBots, [bot.id]);
  const listed = fixture(t);
  const lease = (await listed.cloud.acquire({ chatId: 'chat', requestId: 'listed' })) as CloudLease;
  assert.equal(lease.status, 'leased');
  listed.cloud.allowedBots = ['*'];
  await assert.rejects(
    async () =>
      listed.cloud.act({ chatId: 'chat', jobId: lease.jobId, action: { type: 'screenshot' } }),
    /not authorized/,
  );
  cloud.ownerOf = (id) => (id === bot.id ? 'owner' : null);
  assert.equal((await cloud.acquire({ chatId: 'chat', requestId: 'owned' })).status, 'leased');
});

test('delegated cloud access is the intersection of parent and recipient grants', async (t) => {
  const { cloud, store, bot } = fixture(t, []);
  const child = store.createBot({
    name: 'Child',
    instructions: 'Test',
    provider: 'test',
    model: 'test',
  });
  store.addChat('child-chat', child.id, 'Child', 'chat');
  cloud.allowedBots = [child.id];
  await assert.rejects(
    cloud.acquire({ chatId: 'child-chat', requestId: 'escalation' }),
    /not authorized/,
  );
  cloud.allowedBots.push(bot.id);
  assert.equal(
    (await cloud.acquire({ chatId: 'child-chat', requestId: 'approved' })).status,
    'leased',
  );
});

test(
  'Stop persists its fence before awaiting a provider call; late allocation cannot release a usable lease',
  { timeout: 3000 },
  async (t) => {
    const { cloud, store, bot, provider } = fixture(t);
    let entered!: () => void, release!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    cloud.manager.provider.validate = (async () => {
      entered();
      await gate;
    }) as unknown as ComputerProvider['validate'];
    const acquisition = cloud.acquire({ chatId: 'chat', requestId: 'stop-race' });
    await started;
    const cancelled = cloud.cancelChat('chat');
    const reopened = new Cloud(store, {
      provider,
      config: {
        enabled: true,
        apiKey: 'test-only-not-real',
        budgetMinutes: 100,
        allowedBots: [bot.id],
      },
    });
    const { jobId } = cloud.db.prepare('SELECT id AS jobId FROM cloud_bindings').get() as {
      jobId: string;
    };
    assert.throws(
      () => reopened.manager.authorize(jobId, 'acquire'),
      /cancelled by Stop/,
      'a server that starts again before the provider answers refuses the stopped request',
    );
    clearInterval(reopened.manager.timer ?? undefined);
    release();
    assert.notEqual((await acquisition).status, 'leased');
    await cancelled;
    assert.equal(
      cloud.manager.status().computers.every((c) => c.state === 'paused'),
      true,
    );
  },
);

test('an expired lease can be reacquired without renewing cancellation or an unknown action', async (t) => {
  const { cloud } = fixture(t);
  let now = Date.now();
  cloud.manager.now = () => now;
  const first = (await cloud.acquire({ chatId: 'chat', requestId: 'expired' })) as CloudLease;
  now = first.deadline + 1;
  const next = (await cloud.acquire({ chatId: 'chat', requestId: 'expired' })) as CloudLease;
  assert.equal(next.status, 'leased');
  assert.notEqual(next.leaseId, first.leaseId);
  assert.equal(next.rootId, first.rootId);
  await cloud.cancelChat('chat');
  await assert.rejects(cloud.acquire({ chatId: 'chat', requestId: 'expired' }), /cancelled/);
});

test('recovery preserves budgets, ownership, controller, terminal jobs and unknown-action fences', async (t) => {
  const { cloud } = fixture(t);
  const first = (await cloud.acquire({ chatId: 'chat', requestId: 'guards' })) as CloudLease;
  await cloud.manager.provider.pause(first.providerId);
  await cloud.manager.reconcile();
  cloud.manager.data.spentMs = cloud.manager.budgetMs;
  assert.match(
    (await cloud.acquire({ chatId: 'chat', requestId: 'guards' })).reason!,
    /computer minutes/,
  );
  cloud.manager.data.spentMs = 0;
  await assert.rejects(
    cloud.acquire({ chatId: 'chat', requestId: 'guards', owner: true }),
    /different controller/,
  );
  cloud.ownerOf = () => 'another-account';
  assert.equal((await cloud.acquire({ chatId: 'chat', requestId: 'guards' })).status, 'refused');
  cloud.ownerOf = () => 'owner';
  const recovered = (await cloud.acquire({ chatId: 'chat', requestId: 'guards' })) as CloudLease;
  const c = cloud.manager.checkLease(recovered);
  c.actionPending = { id: 'unknown', type: 'click', generation: c.generation };
  await cloud.manager.provider.pause(c.providerId);
  await cloud.manager.reconcile();
  assert.equal(
    (await cloud.acquire({ chatId: 'chat', requestId: 'guards' })).reason,
    'action_outcome_unknown',
  );
  cloud.manager.data.jobs[first.jobId]!.status = 'completed';
  assert.equal((await cloud.acquire({ chatId: 'chat', requestId: 'guards' })).status, 'completed');
});

test('private model acquisition cannot reuse a saved public profile, while controlled retries keep their profile', async (t) => {
  const controlled = fixture(t).cloud;
  const before = (await controlled.acquire({
    chatId: 'chat',
    requestId: 'existing',
    profile: 'protected',
  })) as CloudLease;
  const after = (await controlled.acquire({
    chatId: 'chat',
    requestId: 'existing',
    defaultProfile: 'public',
  })) as CloudLease;
  assert.equal(after.leaseId, before.leaseId);
  assert.equal(
    controlled.manager.checkLease(after).profile,
    'protected',
    'a new default never changes a saved profile',
  );
  const { cloud } = fixture(t);
  cloud.manager.provider.egressBoundary = () => ({
    publicBrowsing: true,
    browserDoor: true,
    grantsOnly: true,
  });
  const publicLease = (await cloud.acquire({
    chatId: 'chat',
    requestId: 'saved-public',
    profile: 'public',
  })) as CloudLease;
  assert.equal(publicLease.status, 'leased');
  await assert.rejects(
    cloud.acquire({ chatId: 'chat', requestId: 'saved-public', controlledOnly: true }),
    /public_research/,
  );
  assert.equal(cloud.manager.checkLease(publicLease).profile, 'public');
});

test('a computer is needed unless its binding shows no running turn, pending result or open work, and unknown bindings are needed', async (t) => {
  const { cloud, store, bot } = fixture(t);
  assert.equal(
    computerNeeded(store.db, 'no-such-binding'),
    true,
    'an unknown binding is never reclaimed',
  );
  const lone = (await cloud.acquire({ chatId: 'other-chat', requestId: 'no-run' })) as CloudLease;
  assert.equal(
    computerNeeded(store.db, lone.jobId),
    true,
    'a root run that was never recorded keeps the computer',
  );
  const run = store.beginRun('chat', 'turn');
  const lease = (await cloud.acquire({ chatId: 'chat', requestId: 'projection' })) as CloudLease;
  const needed = (why: string) => assert.equal(computerNeeded(store.db, lease.jobId), true, why);
  const spare = (why: string) => assert.equal(computerNeeded(store.db, lease.jobId), false, why);
  needed('a running turn keeps the computer');
  store.finishRun(run!.id, 'completed');
  spare('a finished turn');
  recoverContinuationSchema(store, () => {});
  initializeWorkItems(store.db);
  spare('empty work tables');
  store.db
    .prepare(
      "INSERT INTO action_continuations(id,kind,referenceId,chatId,rootRunId,deadline,status) VALUES ('a','intent','r','chat',?,0,'')",
    )
    .run(run!.rootRunId);
  store.db
    .prepare(
      "INSERT INTO native_continuations(jobId,chatId,rootRunId,status) VALUES ('n','chat',?,'')",
    )
    .run(run!.rootRunId);
  store.db
    .prepare(
      "INSERT INTO work_items(id,botId,account,chatId,title,kind,status,doneWhen,authority,priority,revision,source,created,updated) VALUES ('w',?,'owner','chat','t','task','','d','owner',0,0,'chat',0,0)",
    )
    .run(bot.id);
  for (const [table, open, closed] of [
    ['action_continuations', ['pending', 'submitting', 'observing'], 'completed'],
    ['native_continuations', ['pending', 'submitting', 'observing'], 'completed'],
    ['work_items', ['open', 'waiting'], 'cancelled'],
  ] as const) {
    const set = store.db.prepare(`UPDATE ${table} SET status=?`);
    for (const status of open) {
      set.run(status);
      needed(`${table} ${status}`);
    }
    set.run(closed);
    spare(`${table} ${closed}`);
  }
  store.db.prepare('UPDATE cloud_bindings SET owner=1 WHERE id=?').run(lease.jobId);
  assert.equal(
    computerNeeded(store.db, lease.jobId),
    true,
    'a computer a person took over is never reclaimed',
  );
});
