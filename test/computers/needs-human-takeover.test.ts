import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  noteSignIn,
  NEEDS_HUMAN_LOGIN,
  NEEDS_HUMAN_VERIFY,
  verificationReason,
} from '../../server/computers/needs-human.ts';
import { requestTakeover } from '../../server/computers/cloud-takeover.ts';
import { act as hostAct } from '../../server/computers/host-actions.ts';
import type { WorkerHostProvider } from '../../server/computers/worker-host.ts';
import { handback, release as releaseStep } from '../../server/computers/cloud-steps.ts';
import { formatToolStatus } from '../../server/bots/status-label.ts';
import { toolName, askWords } from '../../contracts/index.ts';
import { CORE_TOOLS } from '../../server/runtime/core-tools.ts';
import {
  ComputerManager,
  type ComputerProvider,
  type ComputerRecord,
  type LeaseGrant,
} from '../../server/computers/manager.ts';
import type { Cloud } from '../../server/computers/cloud.ts';

function fakeManager(now = 1_700_000_000_000): ComputerManager {
  return { now: () => now } as unknown as ComputerManager;
}

function fakeComputer(): ComputerRecord {
  return {
    id: 'comp-1',
    role: 'primary',
    state: 'running',
    providerId: 'prov-1',
    createOperation: undefined,
    generation: 1,
    dirty: false,
    lease: null,
    hardDeadline: 0,
    botId: 'bot-1',
    needsHuman: null,
  };
}

test('verificationReason detects CAPTCHA and Cloudflare walls without false positives on normal pages', () => {
  assert.ok(
    verificationReason({
      ok: true,
      url: 'https://www.rwandair.com/manage-booking',
      title: 'Just a moment...',
      text: 'Verify you are human by completing the action below.',
    }),
  );
  assert.ok(
    verificationReason({
      ok: true,
      url: 'https://challenges.cloudflare.com/turnstile/v0',
      title: 'Security',
      text: 'Checking if the site connection is secure',
    }),
  );
  assert.equal(
    verificationReason({
      ok: true,
      url: 'https://blog.example.com/how-cloudflare-works',
      title: 'Understanding Cloudflare Turnstile and CAPTCHA alternatives',
      text: 'In this long engineering article we compare how anti-bot checks work across CDNs. '.repeat(
        80,
      ),
    }),
    null,
  );
});

test('noteSignIn flags human verification challenges and preserves explicit takeover requests on browse read', () => {
  const manager = fakeManager(12345);
  const computer = fakeComputer();
  const verifyResult = noteSignIn(
    manager,
    computer,
    { type: 'browse', op: 'open', url: 'https://www.rwandair.com/', timeoutMs: 5000 },
    {
      ok: true,
      url: 'https://www.rwandair.com/',
      title: 'Human Verification',
      text: 'Please confirm you are a human to continue.',
    },
  );
  assert.equal(verifyResult.needs, NEEDS_HUMAN_VERIFY);
  assert.match(String(verifyResult.note), /cloud_request_takeover/);
  assert.equal(computer.needsHuman?.host, 'www.rwandair.com');
  assert.ok(computer.needsHuman?.reason);

  computer.needsHuman = {
    at: 12345,
    host: 'www.rwandair.com',
    reason: 'Solve the human verification on rwandair.com',
    requested: true,
  };
  noteSignIn(
    manager,
    computer,
    { type: 'browse', op: 'read', timeoutMs: 5000 },
    { ok: true, url: 'https://www.rwandair.com/', title: 'RwandAir', text: 'Booking page' },
  );
  assert.equal(computer.needsHuman?.requested, true);

  noteSignIn(
    manager,
    computer,
    { type: 'browse', op: 'open', url: 'https://www.rwandair.com/next', timeoutMs: 5000 },
    { ok: true, url: 'https://www.rwandair.com/next', title: 'RwandAir', text: 'Next page' },
  );
  assert.equal(computer.needsHuman, null);

  const loginComputer = fakeComputer();
  const loginResult = noteSignIn(
    manager,
    loginComputer,
    { type: 'browse', op: 'open', url: 'https://accounts.example.com/login', timeoutMs: 5000 },
    { ok: true, url: 'https://accounts.example.com/login', signIn: true },
  );
  assert.equal(loginResult.needs, NEEDS_HUMAN_LOGIN);
  assert.equal(loginComputer.needsHuman?.host, 'accounts.example.com');
});

test('requestTakeover marks needsHuman, saves state, and notifies live listeners', () => {
  const computer = fakeComputer();
  computer.needsHuman = { at: 1000, host: 'www.rwandair.com' };
  let saved = 0;
  const changed: Array<[string, string | null]> = [];
  const fakeCloud = {
    authorize: () => {},
    lease: () => ({
      computerId: 'comp-1',
      jobId: 'job-1',
      generation: 1,
      leaseId: 'l-1',
      providerId: 'prov-1',
    }),
    manager: {
      checkLease: () => computer,
      now: () => 2000,
      save: () => {
        saved += 1;
      },
    },
    onStateChange: (chatId: string, botId: string | null) => {
      changed.push([chatId, botId]);
    },
  } as unknown as Cloud;

  const result = requestTakeover(fakeCloud, {
    jobId: 'job-1',
    chatId: 'chat-1',
    reason: '  Complete the Cloudflare check on rwandair.com  ',
  });
  assert.equal(result.ok, true);
  assert.equal(result.status, 'waiting_for_person');
  assert.equal(result.reason, 'Complete the Cloudflare check on rwandair.com');
  assert.equal(computer.needsHuman?.requested, true);
  assert.equal(computer.needsHuman?.reason, 'Complete the Cloudflare check on rwandair.com');
  assert.equal(saved, 1);
  assert.deepEqual(changed, [['chat-1', 'bot-1']]);
});

test('CORE_TOOLS includes cloud_request_takeover, mail_accounts, and mail_read', () => {
  assert.ok(CORE_TOOLS.has('cloud_request_takeover'));
  assert.ok(CORE_TOOLS.has('mail_accounts'));
  assert.ok(CORE_TOOLS.has('mail_read'));
});

test('noteSignIn detects Booking.com "Let’s make sure you’re human" verification challenge', () => {
  const manager = fakeManager(22222);
  const computer = fakeComputer();
  const verifyResult = noteSignIn(
    manager,
    computer,
    { type: 'browse', op: 'open', url: 'https://account.booking.com/sign-in', timeoutMs: 5000 },
    {
      ok: true,
      url: 'https://account.booking.com/sign-in',
      title: 'Booking.com',
      text: "Let's make sure you're human. Complete the challenge to continue.",
    },
  );
  assert.equal(verifyResult.needs, NEEDS_HUMAN_VERIFY);
  assert.match(String(verifyResult.note), /cloud_request_takeover/);
  assert.equal(computer.needsHuman?.host, 'account.booking.com');
});

test('periodic reconcile ticks do not stack behind a slow reconcile and starve takeover', async (t) => {
  const db = new DatabaseSync(':memory:');
  let now = 1_700_000_000_000;
  let listCalls = 0;
  let releaseList: (() => void) | null = null;
  let currentLabels: Record<string, string> = {};
  const provider = {
    configured: () => true,
    supportsPersistent: () => true,
    containsTakeover: () => true,
    create: async ({ labels }: { labels: Record<string, string> }) => {
      currentLabels = labels;
      return { id: 'host-1/c1', state: 'running', labels };
    },
    list: async () => {
      listCalls++;
      if (listCalls === 1) {
        await new Promise<void>((resolve) => {
          releaseList = resolve;
        });
      }
      return [{ id: 'host-1/c1', state: 'running', labels: currentLabels }];
    },
    inspect: async () => ({ id: 'host-1/c1', state: 'running', labels: currentLabels }),
    contain: async () => {},
    pause: async () => {},
    validate: async () => {},
    setTimeout: async () => {},
  } as unknown as ComputerProvider;
  const manager = new ComputerManager({
    db,
    provider,
    now: () => now,
    tickMs: 15,
    config: { enabled: true, budgetMinutes: 100 },
  });
  t.after(async () => {
    releaseList?.();
    await manager.close();
    db.close();
  });
  const lease = (await manager.acquire('job-1', { botId: 'bot-1' })) as LeaseGrant;
  assert.equal(lease.status, 'leased');
  await new Promise((resolve) => setTimeout(resolve, 90));
  assert.equal(listCalls, 1);
  const takeoverPromise = manager.takeover(lease, { person: 'person:owner' });
  releaseList!();
  const control = await takeoverPromise;
  assert.equal(control.controller, 'person:owner');
  assert.equal(listCalls, 1);
});

test('reconcile backs off failed egress refreshes instead of hammering refreshEgress every tick', async (t) => {
  const db = new DatabaseSync(':memory:');
  let now = 1_700_000_000_000;
  let refreshCalls = 0;
  let shouldFail = true;
  let currentLabels: Record<string, string> = {};
  const provider = {
    configured: () => true,
    supportsPersistent: () => true,
    create: async ({ labels }: { labels: Record<string, string> }) => {
      currentLabels = labels;
      return { id: 'host-1/c1', state: 'running', labels };
    },
    list: async () => [{ id: 'host-1/c1', state: 'running', labels: currentLabels }],
    inspect: async () => ({ id: 'host-1/c1', state: 'running', labels: currentLabels }),
    refreshEgress: async () => {
      refreshCalls++;
      if (shouldFail) throw new Error('egress_unavailable');
      return { refreshed: true };
    },
    pause: async () => {},
    validate: async () => {},
    setTimeout: async () => {},
  } as unknown as ComputerProvider;
  const manager = new ComputerManager({
    db,
    provider,
    now: () => now,
    tickMs: 0,
    config: { enabled: true, budgetMinutes: 100 },
  });
  t.after(async () => {
    await manager.close();
    db.close();
  });
  const lease = (await manager.acquire('job-1', { botId: 'bot-1' })) as LeaseGrant;
  assert.equal(lease.status, 'leased');
  manager.data.computers[0]!.egressRefreshPending = true;
  await manager.reconcile({ periodic: true });
  assert.equal(refreshCalls, 1);
  assert.equal(manager.data.computers[0]!.problem, 'egress_refresh_failed');
  now += 5_000;
  await manager.reconcile({ periodic: true });
  assert.equal(refreshCalls, 1);
  now += 30_000;
  shouldFail = false;
  await manager.reconcile({ periodic: true });
  assert.equal(refreshCalls, 2);
  assert.equal(manager.data.computers[0]!.problem, null);
  assert.equal(manager.data.computers[0]!.egressRefreshPending, false);
});

test('reconcile stops retrying non-recoverable egress_route_mismatch until the computer is paused or replaced', async (t) => {
  const db = new DatabaseSync(':memory:');
  let now = 1_700_000_000_000;
  let refreshCalls = 0;
  let providerId = 'host-1/c1';
  let state = 'running';
  let shouldMismatch = true;
  let currentLabels: Record<string, string> = {};
  const provider = {
    configured: () => true,
    supportsPersistent: () => true,
    create: async ({ labels }: { labels: Record<string, string> }) => {
      currentLabels = labels;
      state = 'running';
      return { id: providerId, state, labels };
    },
    resume: async () => {
      providerId = 'host-1/c2';
      state = 'running';
      return { id: providerId, state, labels: currentLabels };
    },
    list: async () => [{ id: providerId, state, labels: currentLabels }],
    inspect: async () => ({ id: providerId, state, labels: currentLabels }),
    refreshEgress: async () => {
      refreshCalls++;
      if (shouldMismatch)
        throw Object.assign(new Error('egress_unavailable'), {
          code: 'egress_unavailable',
          definitive: true,
          reason: 'egress_route_mismatch',
        });
      return { refreshed: true };
    },
    pause: async () => {
      state = 'paused';
    },
    validate: async () => {},
    setTimeout: async () => {},
  } as unknown as ComputerProvider;
  const manager = new ComputerManager({
    db,
    provider,
    now: () => now,
    tickMs: 0,
    config: { enabled: true, budgetMinutes: 100 },
  });
  t.after(async () => {
    await manager.close();
    db.close();
  });
  const lease = (await manager.acquire('job-1', { botId: 'bot-1' })) as LeaseGrant;
  assert.equal(lease.status, 'leased');
  manager.data.computers[0]!.egressRefreshPending = true;
  await manager.reconcile();
  assert.equal(refreshCalls, 1);
  assert.equal(manager.data.computers[0]!.problem, 'egress_refresh_failed');

  for (const stepMs of [5_000, 60_000, 600_000]) {
    now += stepMs;
    await manager.reconcile();
  }
  assert.equal(refreshCalls, 1);

  await manager.pause(manager.data.computers[0]!, 'stopped_by_owner');
  shouldMismatch = false;
  const resumed = (await manager.acquire('job-2', { botId: 'bot-1' })) as LeaseGrant;
  assert.equal(resumed.status, 'leased');
  manager.data.computers[0]!.egressRefreshPending = true;
  await manager.reconcile();
  assert.equal(refreshCalls, 2);
  assert.equal(manager.data.computers[0]!.problem, null);
});

test('host-actions preserves structured BrowseControl objects and compact browse snapshots', async () => {
  const control = { tag: 'input', role: 'text', text: 'Email address', name: 'email' };
  const fakeHost = (result: Record<string, unknown>) =>
    ({
      parse: () => ({ workerId: 'w1', local: 'c1' }),
      egressCall: async () => result,
      egressBoundary: () => ({ publicWeb: true, grantsOnly: false }),
      browseOrigins: [],
      onEgressDenied: undefined,
      onEgressCrossings: undefined,
    }) as unknown as WorkerHostProvider;

  const read = (await hostAct(
    fakeHost({
      ok: true,
      url: 'https://example.com/login',
      title: 'Sign in',
      text: 'Enter your email',
      controls: [control],
      links: ['https://example.com/help'],
    }),
    'w1/c1',
    { type: 'browse', op: 'read', timeoutMs: 10_000 },
    {},
  )) as Record<string, unknown>;
  assert.deepEqual(read.controls, [control]);

  const filled = (await hostAct(
    fakeHost({
      ok: true,
      url: 'https://example.com/step2',
      title: 'Step 2',
      text: 'Choose your slot',
      controls: [{ tag: 'button', role: 'button', text: 'Continue', name: null }],
      filled: 3,
      failed: ['optional_note'],
    }),
    'w1/c1',
    {
      type: 'browse',
      op: 'fill',
      fields: [{ target: 'Email', text: 'sam@example.com' }],
      timeoutMs: 10_000,
    },
    {},
  )) as Record<string, unknown>;
  assert.equal(filled.text, 'Choose your slot');
  assert.equal(filled.filled, 3);
  assert.deepEqual(filled.failed, ['optional_note']);
  assert.deepEqual(filled.controls, [
    { tag: 'button', role: 'button', text: 'Continue', name: null },
  ]);
});

test('needsHuman protects waiting computer from idle reaping and exposes control/needs metadata', async (t) => {
  const db = new DatabaseSync(':memory:');
  let now = 1_700_000_000_000;
  let paused = 0;
  let currentLabels: Record<string, string> = {};
  const provider = {
    configured: () => true,
    supportsPersistent: () => false,
    containsTakeover: () => true,
    contain: async () => {},
    create: async ({ labels }: { labels: Record<string, string> }) => {
      currentLabels = labels;
      return { id: 'host-1/c1', state: 'running', labels };
    },
    list: async () => [{ id: 'host-1/c1', state: 'running', labels: currentLabels }],
    inspect: async () => ({ id: 'host-1/c1', state: 'running', labels: currentLabels }),
    pause: async () => {
      paused++;
    },
    validate: async () => {},
    setTimeout: async () => {},
  } as unknown as ComputerProvider;
  const manager = new ComputerManager({
    db,
    provider,
    now: () => now,
    tickMs: 0,
    inUse: () => false,
    config: { enabled: true, budgetMinutes: 100, idleMs: 60_000 },
  });
  t.after(async () => {
    await manager.close();
    db.close();
  });
  const lease = (await manager.acquire('job-1', { botId: 'bot-1' })) as LeaseGrant;
  assert.equal(lease.status, 'leased');
  const computer = manager.data.computers[0]!;
  computer.needsHuman = {
    at: now,
    host: 'bank.example.com',
    reason: 'Please complete 2FA',
    requested: true,
  };
  now += 120_000;
  assert.equal(manager.needed(computer), true);
  assert.equal(manager.idle(computer), false);
  await manager.reconcile();
  assert.equal(paused, 0);

  const statusBefore = manager.status().computers[0]!;
  assert.equal(statusBefore.needsHumanHost, 'bank.example.com');
  assert.equal(statusBefore.controlSince, null);

  await manager.takeover(lease, { person: 'person:owner' });
  const statusHeld = manager.status().computers[0]!;
  assert.equal(statusHeld.controlSince, now);
  assert.equal(statusHeld.controlExpiresAt, now + 5 * 60_000);
});

test('bot cloud_release cannot kill a computer while a person holds control, and handback forwards notes', async () => {
  const computer = fakeComputer();
  computer.lease = { leaseId: 'l1', jobId: 'job-1', rootId: 'r1', generation: 1, deadline: 0 };
  computer.control = { by: 'person:owner', since: 1000, lastInput: 1000, note: null };
  computer.needsHuman = { at: 900, host: 'shop.example.com', reason: 'Sign in', requested: true };
  let releasedCalled = false;
  let handedBack: Record<string, unknown> | null = null;
  let handbackNote: string | null = null;
  const cloud = {
    authorize: () => {},
    lease: () => ({
      status: 'leased',
      computerId: 'comp-1',
      providerId: 'prov-1',
      checkpointId: null,
      ...computer.lease!,
    }),
    controlledLease: () => ({
      status: 'leased',
      computerId: 'comp-1',
      providerId: 'prov-1',
      checkpointId: null,
      ...computer.lease!,
    }),
    stills: { describe: () => ({ line: 'opening shop.example.com', version: 1 }) },
    store: { chat: () => ({ botId: 'bot-1' }) },
    manager: {
      data: { computers: [computer] },
      release: async (_lease: unknown, opts?: { keepIfControlled?: boolean }) => {
        if (opts?.keepIfControlled && computer.control) return { kept: true };
        releasedCalled = true;
        return { paused: true };
      },
      handback: async (_lease: unknown, opts: { note?: string | null }) => {
        handbackNote = opts.note ?? null;
        const changed = Boolean(computer.control);
        const hadNeedsHuman = Boolean(computer.needsHuman);
        const lastHost = computer.needsHuman?.host ?? null;
        computer.control = null;
        computer.needsHuman = null;
        return { controller: 'bot', revision: 2, changed, hadNeedsHuman, lastHost };
      },
    },
    onStateChange: () => {},
    onHandBack: (info: Record<string, unknown>) => {
      handedBack = info;
    },
  } as unknown as Cloud;

  const kept = await releaseStep(cloud, { jobId: 'job-1', chatId: 'chat-1', owner: false });
  assert.equal(releasedCalled, false);
  assert.equal((kept as { status: string }).status, 'kept');

  await handback(cloud, {
    jobId: 'job-1',
    chatId: 'chat-1',
    note: 'Signed in and selected Tuesday delivery',
  });
  assert.equal(handbackNote, 'Signed in and selected Tuesday delivery');
  assert.equal(
    (handedBack as { note?: string } | null)?.note,
    'Signed in and selected Tuesday delivery',
  );
  assert.equal((handedBack as { lastHost?: string } | null)?.lastHost, 'shop.example.com');

  handedBack = null;
  await handback(cloud, {
    jobId: 'job-1',
    chatId: 'chat-1',
    note: 'Duplicate click after control already returned',
  });
  assert.equal(handedBack, null);
});

test('serialized takeover blocks concurrent bot cloud_release, deduplicates concurrent handback, sanitizes UTF-8 notes, and isolates chat needsHuman', async (t) => {
  const db = new DatabaseSync(':memory:');
  db.exec(
    `CREATE TABLE cloud_bindings (id TEXT PRIMARY KEY, requestKey TEXT UNIQUE NOT NULL, chatId TEXT NOT NULL, botId TEXT NOT NULL, rootId TEXT NOT NULL, lease TEXT, created INTEGER NOT NULL, owner INTEGER NOT NULL DEFAULT 0)`,
  );
  let releaseContain!: () => void;
  const containStarted = new Promise<void>((resolve) => {
    releaseContain = resolve;
  });
  let finishContain!: () => void;
  const containGate = new Promise<void>((resolve) => {
    finishContain = resolve;
  });
  let state = 'running';
  const provider = {
    configured: () => true,
    containsTakeover: () => true,
    create: async ({ labels }: { labels: Record<string, string> }) => ({
      id: 'host-1/c-race',
      state: 'running',
      labels,
    }),
    resume: async () => ({ id: 'host-1/c-race', state: 'running', labels: {} }),
    list: async () => [{ id: 'host-1/c-race', state, labels: {} }],
    inspect: async () => ({ id: 'host-1/c-race', state, labels: {} }),
    pause: async () => {
      state = 'paused';
    },
    contain: async () => {
      releaseContain();
      await containGate;
    },
    validate: async () => {},
    setTimeout: async () => {},
  } as unknown as ComputerProvider;
  const manager = new ComputerManager({
    db,
    provider,
    tickMs: 0,
    config: { enabled: true, budgetMinutes: 100 },
  });
  t.after(async () => {
    await manager.close();
    db.close();
  });

  const lease = (await manager.acquire('job-race', { botId: 'bot-1' })) as LeaseGrant;
  assert.equal(lease.status, 'leased');
  db.prepare('INSERT INTO cloud_bindings VALUES (?,?,?,?,?,?,?,0)').run(
    'job-old',
    'rk-old',
    'chat-a',
    'bot-1',
    'root-a',
    JSON.stringify({ ...lease, jobId: 'job-old' }),
    1000,
  );
  db.prepare('INSERT INTO cloud_bindings VALUES (?,?,?,?,?,?,?,0)').run(
    'job-race',
    'rk-race',
    'chat-b',
    'bot-1',
    'root-b',
    JSON.stringify(lease),
    2000,
  );
  manager.data.computers[0]!.needsHuman = {
    at: Date.now(),
    host: 'bank.example.com',
    reason: 'Approve 2FA',
    requested: true,
  };

  const handbackCalls: Record<string, unknown>[] = [];
  const cloud = {
    db,
    manager,
    authorize: () => {},
    requireHosts: () => {},
    ownerOf: () => 'owner',
    binding: (id: string) => ({ id, botId: 'bot-1', owner: 0, lease: JSON.stringify(lease) }),
    lease: () => lease,
    controlledLease: () => lease,
    controlError: (err: unknown) => err,
    stills: { describe: () => null },
    store: { chat: () => ({ botId: 'bot-1' }) },
    onStateChange: () => {},
    onHandBack: (info: Record<string, unknown>) => {
      handbackCalls.push(info);
    },
  } as unknown as Cloud;

  const { clearNeedsHumanForChat } = await import('../../server/computers/cloud-takeover.ts');
  assert.equal(clearNeedsHumanForChat(cloud, 'chat-a'), false);
  assert.equal(manager.data.computers[0]!.needsHuman?.host, 'bank.example.com');

  const takeoverPromise = manager.takeover(lease, { person: 'person:owner' });
  await containStarted;
  const releasePromise = releaseStep(cloud, { jobId: 'job-race', chatId: 'chat-b', owner: false });
  finishContain();
  await takeoverPromise;
  const releaseResult = (await releasePromise) as { status: string };
  assert.equal(releaseResult.status, 'kept');
  assert.equal(manager.data.computers[0]!.state, 'running');
  assert.equal(manager.data.computers[0]!.control?.by, 'person:owner');

  const multiByteNote = `${'✅日本語テスト'.repeat(40)}\u0000\u0007 done`;
  const [first, second] = await Promise.all([
    handback(cloud, { jobId: 'job-race', chatId: 'chat-b', note: multiByteNote }),
    handback(cloud, { jobId: 'job-race', chatId: 'chat-b', note: multiByteNote }),
  ]);
  assert.equal(first.controller, 'bot');
  assert.equal(second.controller, 'bot');
  assert.equal(handbackCalls.length, 1);
  const deliveredNote = String(handbackCalls[0]!.note ?? '');
  assert.ok(Buffer.byteLength(deliveredNote, 'utf8') <= 500);
  assert.equal(deliveredNote.includes('\u0000'), false);
});

test('display labels cover cloud_request_takeover, browser targets, and computer attention', () => {
  assert.equal(toolName('cloud_request_takeover'), 'Asking you to take over its browser');
  assert.equal(askWords('computer-job-1'), 'Needs you in its browser');
  assert.equal(
    formatToolStatus('cloud_action', {
      action: { type: 'browse', op: 'click', target: 'Continue' },
    }),
    'Clicking “Continue”',
  );
  assert.equal(
    formatToolStatus('cloud_action', {
      action: {
        type: 'browse',
        op: 'fill',
        fields: [
          { target: 'Email', text: 'a@b.com' },
          { target: 'Postcode', text: 'MK40' },
        ],
      },
    }),
    'Filling 2 fields in its browser',
  );
});
