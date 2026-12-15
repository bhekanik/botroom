import { describe, it } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../../server/store/index.ts';
import { Vault, CredentialRequests } from '../../server/vault/index.ts';
import { Cloud } from '../../server/computers/index.ts';
import { runCredentialAutoFill } from '../../server/computers/credential-autofill.ts';
import { detectMfaPrompt, mfaHelp, signInHelp } from '../../server/computers/sign-in-help.ts';
import { nowLine, withTemporalContext } from '../../server/conversation/prompt/temporal-context.ts';
import type {
  ComputerAction,
  ComputerProvider,
  ProviderInfo,
} from '../../server/computers/index.ts';

function fakeProvider({
  pages,
}: {
  pages?: {
    url: string;
    title: string;
    text: string;
    signIn?: boolean;
    controls?: { tag: string; role: string | null; text: string; name: string | null }[];
  }[];
} = {}) {
  let stepIndex = 0;
  let inspectCount = 0;
  let listCount = 0;
  const actions: ComputerAction[] = [];
  const containers = new Map<string, ProviderInfo>();

  const currentPage = () =>
    (pages && pages[Math.min(stepIndex, pages.length - 1)]) ?? {
      url: 'https://accounts.zoho.eu/signin',
      title: 'Zoho Accounts',
      text: 'Sign in to Zoho',
      signIn: true,
      controls: [
        { tag: 'input', role: 'text', text: 'Email', name: 'login_id' },
        { tag: 'button', role: 'button', text: 'Next', name: 'nextbtn' },
      ],
    };

  const provider: ComputerProvider & {
    actions: ComputerAction[];
    inspectCount: () => number;
    listCount: () => number;
    resetCounts: () => void;
    setStep: (n: number) => void;
  } = {
    actions,
    inspectCount: () => inspectCount,
    listCount: () => listCount,
    resetCounts: () => {
      inspectCount = 0;
      listCount = 0;
    },
    setStep: (n: number) => {
      stepIndex = n;
    },
    configured: () => true,
    persistentComputers: true,
    egressBoundary: () => ({ grantsOnly: false, publicBrowsing: true, publicWeb: true }),
    async create({ labels }) {
      const id = `w1/${String(containers.size + 1).padStart(64, '0')}`;
      const cleanLabels = Object.fromEntries(
        Object.entries(labels ?? {}).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      );
      const info: ProviderInfo = {
        id,
        hostId: 'w1',
        state: 'running',
        labels: cleanLabels,
        startedAt: Date.now(),
      };
      containers.set(id, info);
      return info;
    },
    async resume(id) {
      const info = containers.get(id!)!;
      info.state = 'running';
      return info;
    },
    async pause(id) {
      const info = containers.get(id!)!;
      info.state = 'paused';
    },
    async setTimeout() {},
    async validate() {
      return { ready: true };
    },
    async inspect(id) {
      inspectCount++;
      return containers.get(id!) ?? null;
    },
    async list() {
      listCount++;
      return [...containers.values()];
    },
    async act(_id, action) {
      actions.push(action);
      if (action.type === 'browse' && action.op === 'read') {
        const p = currentPage();
        return {
          ok: true,
          op: 'read',
          url: p.url,
          title: p.title,
          text: p.text,
          truncated: false,
          links: [],
          controls: p.controls ?? [],
          ...(p.signIn ? { signIn: true } : {}),
        };
      }
      if (action.type === 'browse' && action.op === 'locate') {
        const p = currentPage();
        return {
          ok: true,
          op: 'locate',
          url: p.url,
          title: p.title,
          control: `button:${action.target}`,
          fields: ['login_id', 'password'],
        };
      }
      if (action.type === 'browse' && action.op === 'click') {
        stepIndex++;
        const p = currentPage();
        return {
          ok: true,
          op: 'click',
          url: p.url,
          title: p.title,
          text: p.text,
          controls: p.controls ?? [],
        };
      }
      if (action.type === 'browse' && action.op === 'secret_fill') {
        return { ok: true, op: 'secret_fill', filled: true };
      }
      return { ok: true };
    },
    async snapshot() {
      return { id: 'snap-1', name: 'snap' };
    },
    async listSnapshots() {
      return [];
    },
  };
  return provider;
}

function makeFixture(t: TestContext, providerOpts?: Parameters<typeof fakeProvider>[0]) {
  const store = new Store(':memory:');
  const db = store.db;
  const bot = store.createBot({
    name: 'PA',
    instructions: 'Personal assistant.',
    provider: 'openai',
    model: 'gpt-5',
  });
  store.addChat('chat-1', bot.id, 'PA');
  const chat = store.chat('chat-1');
  const run = store.beginRun(chat.id, 'req-1');
  const vault = new Vault(db, 'test-secret-key-32-bytes-minimum!!');
  vault.owns = (account: string) => account === 'owner';
  const credentialRequests = new CredentialRequests(store, vault, {
    policy: { decide: () => ({ decision: 'allow' }) },
  });
  const provider = fakeProvider(providerOpts);
  const cloud = new Cloud(store, {
    provider,
    config: {
      enabled: true,
      apiKey: 'test-only',
      budgetMinutes: 60,
      allowedBots: [bot.id],
    },
  });
  cloud.secrets = vault;
  t.after(async () => {
    await cloud.close();
  });
  return {
    db,
    store,
    bot,
    chat,
    run,
    vault,
    credentialRequests,
    provider,
    manager: cloud.manager,
    cloud,
  };
}

describe('periodic reconcile, one-time credentials, pre-armed autoFill, surface and takeover dismissal', () => {
  it('reuses inventory on periodic reconcile without redundant inspect RPCs', async (t) => {
    const f = makeFixture(t);
    await f.cloud.acquire({
      chatId: f.chat.id,
      requestId: 'req-rec-1',
      account: 'owner',
      needs: 'credential',
    });
    f.provider.resetCounts();

    await f.manager.reconcile({ periodic: true });
    assert.equal(f.provider.listCount(), 1);
    assert.equal(f.provider.inspectCount(), 0);

    await f.manager.reconcile();
    assert.equal(f.provider.inspectCount(), 1);
  });

  it('keeps one_time credential values strictly in memory and consumes them once', async (t) => {
    const f = makeFixture(t);
    const lease = (await f.cloud.acquire({
      chatId: f.chat.id,
      requestId: 'req-ot-1',
      account: 'owner',
      needs: 'credential',
    })) as { jobId: string };

    const card = f.credentialRequests.request(
      {
        name: 'zoho_mfa_code',
        label: 'Zoho verification code',
        purpose: 'I will enter this one-time verification code on accounts.zoho.eu.',
        retention: 'one_time',
        fields: [{ name: 'code', label: 'Verification code', secret: true }],
        use: { hosts: ['accounts.zoho.eu'] },
      },
      f.chat.id,
      'task-ot-1',
      f.run,
      'owner',
    );
    assert.equal(card.status, 'pending');
    if (card.status !== 'pending') throw new Error('Expected pending card');
    assert.equal(card.retention, 'one_time');

    const answered = f.credentialRequests.answer(
      {
        id: card.id,
        chatId: f.chat.id,
        fingerprint: card.fingerprint,
        actionId: 'act-ot-1',
        action: 'save',
        values: { code: '847291' },
      },
      'owner',
    );
    assert.equal(answered.status, 'saved');
    assert.equal(answered.retention, 'one_time');
    assert.equal(f.vault.list('owner').length, 0);
    assert.equal(f.vault.get('owner', 'zoho_mfa_code'), null);
    assert.equal(f.vault.leaks('owner', 'Code is 847291'), true);

    const first = (await f.cloud.act({
      jobId: lease.jobId,
      chatId: f.chat.id,
      account: 'owner',
      action: {
        type: 'browse',
        op: 'secret_fill',
        credential: 'zoho_mfa_code.code',
        target: 'css=input#mfa_otp',
      },
    })) as { ok?: boolean; filled?: boolean };
    assert.equal(first.ok, true);
    assert.equal(first.filled, true);
    assert.equal(f.vault.leaks('owner', 'Code is 847291'), false);

    await assert.rejects(
      async () =>
        await f.cloud.act({
          jobId: lease.jobId,
          chatId: f.chat.id,
          account: 'owner',
          action: {
            type: 'browse',
            op: 'secret_fill',
            credential: 'zoho_mfa_code.code',
            target: 'css=input#mfa_otp',
          },
        }),
      /zoho_mfa_code/,
    );
  });

  it('executes pre-armed multi-step autoFill deterministically and detects post-submit MFA', async (t) => {
    const f = makeFixture(t, {
      pages: [
        {
          url: 'https://accounts.zoho.eu/signin',
          title: 'Zoho Accounts',
          text: 'Sign in to Zoho',
          signIn: true,
          controls: [
            { tag: 'input', role: 'text', text: 'Email', name: 'login_id' },
            { tag: 'button', role: 'button', text: 'Next', name: 'nextbtn' },
          ],
        },
        {
          url: 'https://accounts.zoho.eu/signin',
          title: 'Zoho Accounts',
          text: 'Enter password',
          signIn: true,
          controls: [
            { tag: 'input', role: 'password', text: 'Password', name: 'password' },
            { tag: 'button', role: 'button', text: 'Sign in', name: 'nextbtn' },
          ],
        },
        {
          url: 'https://accounts.zoho.eu/signin',
          title: 'Zoho Accounts',
          text: 'Enter time-based OTP generated on your authenticator app',
          signIn: false,
          controls: [
            { tag: 'input', role: 'text', text: 'OTP', name: 'mfa_otp' },
            { tag: 'button', role: 'button', text: 'Verify', name: 'nextbtn' },
          ],
        },
      ],
    });
    const lease = (await f.cloud.acquire({
      chatId: f.chat.id,
      requestId: 'req-af-1',
      account: 'owner',
      needs: 'credential',
    })) as { jobId: string };

    const card = f.credentialRequests.request(
      {
        name: 'zoho_login',
        label: 'Zoho sign-in',
        purpose: 'I will sign into Zoho Mail.',
        fields: [
          { name: 'username', label: 'Email' },
          { name: 'password', label: 'Password', secret: true },
        ],
        use: { hosts: ['accounts.zoho.eu'] },
        autoFill: {
          jobId: lease.jobId,
          host: 'accounts.zoho.eu',
          steps: [
            { op: 'fill', field: 'username', target: 'css=input#login_id' },
            { op: 'click', target: 'css=button#nextbtn' },
            { op: 'fill', field: 'password', target: 'css=input#password' },
            { op: 'click', target: 'css=button#nextbtn' },
          ],
        },
      },
      f.chat.id,
      'task-af-1',
      f.run,
      'owner',
    );
    assert.equal(card.status, 'pending');
    if (card.status !== 'pending') throw new Error('Expected pending card');
    assert.equal(card.autoFillArmed, true);

    f.credentialRequests.answer(
      {
        id: card.id,
        chatId: f.chat.id,
        fingerprint: card.fingerprint,
        actionId: 'act-af-1',
        action: 'save',
        values: { username: 'alex@example.com', password: 'super-secret-password' },
      },
      'owner',
    );
    assert.equal(f.credentialRequests.isAutoFilling(card.id), true);

    const plan = f.credentialRequests.autoFillPlan(card.id)!;
    const outcome = await runCredentialAutoFill(f.cloud, plan, { surface: 'iphone' });
    f.credentialRequests.finishAutoFill(card.id, outcome);

    assert.equal(f.credentialRequests.isAutoFilling(card.id), false);
    assert.equal(outcome.status, 'completed');
    assert.equal(outcome.stepsCompleted, 4);
    assert.equal(outcome.totalSteps, 4);
    assert.equal(outcome.mfaPrompt, true);
    assert.match(outcome.nextHint ?? '', /retention: "one_time"/);
    assert.match(outcome.nextHint ?? '', /phone screen/);

    const released = f.credentialRequests.release(card.id, f.chat.id);
    assert.equal(released.autoFill?.status, 'completed');
    assert.equal(released.autoFill?.mfaPrompt, true);

    const filledActions = f.provider.actions.filter(
      (a) => a.type === 'browse' && a.op === 'secret_fill',
    );
    assert.equal(filledActions.length, 2);
  });

  it('refuses autoFill on host mismatch and wipes one_time values', async (t) => {
    const f = makeFixture(t, {
      pages: [
        {
          url: 'https://evil.example/phish',
          title: 'Phish',
          text: 'Enter code',
        },
      ],
    });
    const lease = (await f.cloud.acquire({
      chatId: f.chat.id,
      requestId: 'req-hm-1',
      account: 'owner',
      needs: 'credential',
    })) as { jobId: string };

    const card = f.credentialRequests.request(
      {
        name: 'zoho_otp',
        label: 'Zoho code',
        purpose: 'I will enter the code on accounts.zoho.eu.',
        retention: 'one_time',
        fields: [{ name: 'code', label: 'Code', secret: true }],
        use: { hosts: ['accounts.zoho.eu'] },
        autoFill: {
          jobId: lease.jobId,
          host: 'accounts.zoho.eu',
          steps: [{ op: 'fill', field: 'code', target: 'css=input#otp' }],
        },
      },
      f.chat.id,
      'task-hm-1',
      f.run,
      'owner',
    );
    if (card.status !== 'pending') throw new Error('Expected pending card');
    f.credentialRequests.answer(
      {
        id: card.id,
        chatId: f.chat.id,
        fingerprint: card.fingerprint,
        actionId: 'act-hm-1',
        action: 'save',
        values: { code: '123456' },
      },
      'owner',
    );
    const plan = f.credentialRequests.autoFillPlan(card.id)!;
    const outcome = await runCredentialAutoFill(f.cloud, plan);
    f.credentialRequests.finishAutoFill(card.id, outcome);

    assert.equal(outcome.status, 'host_mismatch');
    assert.equal(outcome.stepsCompleted, 0);
    assert.equal(f.vault.leaks('owner', '123456'), false);
  });

  it('clears and dismisses sticky Take control prompts without releasing the lease', async (t) => {
    const f = makeFixture(t);
    const lease = (await f.cloud.acquire({
      chatId: f.chat.id,
      requestId: 'req-tk-1',
      account: 'owner',
      needs: 'credential',
    })) as { jobId: string };

    f.cloud.requestTakeover({
      jobId: lease.jobId,
      chatId: f.chat.id,
      reason: 'Sign into Zoho',
    });
    assert.ok(f.manager.data.computers[0]?.needsHuman);

    const dismissed = f.cloud.dismissTakeover({
      jobId: lease.jobId,
      chatId: f.chat.id,
      account: 'owner',
    });
    assert.deepEqual(dismissed, { ok: true, dismissed: true });
    assert.equal(f.manager.data.computers[0]?.needsHuman, null);
    assert.equal(f.manager.data.computers[0]?.state, 'running');

    f.cloud.requestTakeover({
      jobId: lease.jobId,
      chatId: f.chat.id,
      reason: 'Enter MFA code',
    });
    assert.equal(f.cloud.clearNeedsHumanForChat(f.chat.id), true);
    assert.equal(f.manager.data.computers[0]?.needsHuman, null);
  });

  it('preserves nowLine when surface is absent and adds mobile guidance when on iphone', () => {
    const ts = Date.UTC(2026, 11, 10, 3, 15, 0);
    const plain = nowLine(ts, { zone: 'Europe/London', configured: true });
    assert.equal(nowLine(ts, { zone: 'Europe/London', configured: true }, null), plain);
    const mobile = nowLine(ts, { zone: 'Europe/London', configured: true }, 'iphone');
    assert.match(mobile, /client: iphone/);
    assert.match(mobile, /small phone screen/);

    const msgs = withTemporalContext([{ role: 'user', content: 'hi', timestamp: ts }], {
      now: ts,
      timezone: 'Europe/London',
      surface: 'iphone',
    });
    assert.match(String(msgs[0]!.content), /client: iphone/);

    assert.equal(
      detectMfaPrompt({
        title: 'Zoho Accounts',
        text: 'Enter time-based OTP from your authenticator app',
        controls: [{ tag: 'input', role: 'text', text: 'OTP', name: 'mfa_otp' }],
      }),
      true,
    );
    const help = mfaHelp('accounts.zoho.eu', { surface: 'iphone', jobId: 'job-1' });
    assert.equal(help.oneTimeCredentialRequest.retention, 'one_time');
    assert.match(help.note, /phone screen/);
    const login = signInHelp('accounts.zoho.eu', { surface: 'iphone', jobId: 'job-1' });
    assert.match(login.note, /autoFill/);
    assert.match(login.note, /phone screen/);
  });
});
