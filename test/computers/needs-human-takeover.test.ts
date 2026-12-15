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
