import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type { AssistantMessage, JsonObject } from '@earendil-works/pi-ai';
import type { ComputerProvider } from '../../server/computers/index.ts';
import type { ProviderCallOptions, ProviderReady } from '../../server/computers/provider.ts';

type Call = [string, JsonObject];
type Plan = { calls: Call[] };
type Step = { type: string; op?: string; url?: string; command?: string };
type StandInProvider = Omit<ComputerProvider, 'validate' | 'act'> & {
  validate(id: string | null, options: { deadline: number }): Promise<ProviderReady | void>;
  act(
    id: string | null,
    action: Step,
    options: ProviderCallOptions & { botId: string | null; jobId: string | null },
  ): Promise<object>;
};
type Card = ReturnType<Awaited<ReturnType<typeof rig>>['egressCards']>[number];

function scripted(plan: Plan) {
  const m = createModels() as ReturnType<typeof createModels> & { results: string[] };
  m.setProvider(openaiProvider());
  m.results = [];
  m.streamSimple = (model, context) => {
    const last = context.messages.findLastIndex((x) => x.role === 'user');
    const results = context.messages.slice(last + 1).filter((x) => x.role === 'toolResult');
    if (results.length) m.results.push(JSON.stringify(results.at(-1)!.content));
    const next = plan.calls[results.length];
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: next
        ? [{ type: 'toolCall', id: randomUUID(), name: next[0], arguments: next[1] }]
        : [{ type: 'text', text: 'Done.' }],
      stopReason: next ? 'toolUse' : 'stop',
      timestamp: Date.now(),
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    };
    const stream = createAssistantMessageEventStream();
    queueMicrotask(() => {
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
    });
    return stream;
  };
  return m;
}

async function rig(t: TestContext) {
  const reached: string[] = [],
    opened: string[] = [];
  const cloudProvider = fake<StandInProvider>({
    async list() {
      return [];
    },
    async create({ labels }) {
      return { id: 'vm-1', state: 'running', labels };
    },
    async inspect() {
      return { id: 'vm-1', state: 'running' };
    },
    async validate() {},
    async setTimeout() {},
    async resume() {
      return { id: 'vm-1', state: 'running' };
    },
    async pause() {},
    async snapshot() {
      return { id: 'snap' };
    },
    egressBoundary() {
      return { grantsOnly: true };
    },
    async act(_id, action, options) {
      if (action.type === 'browse' && action.op === 'open') {
        opened.push(action.url!);
        if (!options.egress!.includes(new URL(action.url!).hostname))
          return { ok: false, op: 'open', error: 'browse_origin_denied' };
        if (action.url!.includes('tracked'))
          this.onEgressDenied?.(
            { workerId: 'host-1', botId: options.botId, jobId: options.jobId },
            [{ host: 'log.tracker.example', reason: 'not_allowed', at: Date.now() }],
          );
        return { ok: true, op: 'open', url: action.url, title: 'Page' };
      }
      if (action.type !== 'shell') return { ok: true };
      const hosts = [...action.command!.matchAll(/https:\/\/([a-z0-9.-]+)/g)].map(
        (match) => match[1]!,
      );
      const refused = hosts.filter((host) => !options.egress!.includes(host));
      const at = Date.now();
      if (refused.length)
        this.onEgressDenied?.(
          { workerId: 'host-1', botId: options.botId, jobId: options.jobId },
          refused.map((host) => ({
            host,
            reason: host.startsWith('192.') ? 'private_not_opted_in' : 'not_allowed',
            at,
          })),
        );
      reached.push(...hosts.filter((host) => options.egress!.includes(host)));
      return refused.length
        ? { exitCode: 56, stdout: '', stderr: 'curl: (56) CONNECT tunnel failed, response 403' }
        : { exitCode: 0, stdout: '200', stderr: '' };
    },
  }) as ComputerProvider;
  const plan: Plan = { calls: [] };
  const models = scripted(plan);
  const dir = await mkdtemp(join(tmpdir(), 'botroom-egress-card-'));
  const runtime = await createRuntime(dir, {
    models,
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    keySecret: 'test-secret-that-is-long-enough-1234',
    cloudProvider,
    cloudConfig: {
      enabled: true,
      apiKey: 'test-only-not-real',
      budgetMinutes: 100,
      allowedBots: [],
    },
  });
  t.after(async () => {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const bot = runtime.createBot({ name: 'Fetcher' });
  runtime.cloud.allowedBots.push(bot.id);
  const chat = await runtime.createChat(bot.id);
  const { jobId } = (await runtime.cloud.acquire({ chatId: chat.id, requestId: 'bot-fetch' })) as {
    jobId: string;
  };
  assert.ok(jobId);
  const ask = async (text: string, calls: Call[]) => {
    plan.calls = calls;
    await (
      await runtime.submit(chat.id, text, randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account: 'owner',
      })
    ).wait(ctx);
    plan.calls = [];
  };
  const egressCards = () =>
    runtime.policy.cards().filter((card) => card.chatId === chat.id && card.payload.egressHost);
  const stepCards = () =>
    runtime.policy
      .cards()
      .filter(
        (card) =>
          card.chatId === chat.id && card.payload.kind === 'tool' && !card.payload.egressHost,
      );
  return { runtime, models, bot, chat, jobId, ask, reached, opened, egressCards, stepCards };
}

const curl = (jobId: string, url: string): Call => [
  'cloud_action',
  { jobId, action: { type: 'shell', command: `curl ${url}` } },
];

test('a host the proxy refused raises one grant-only card, and after the grant the same step reaches it', async (t) => {
  const { runtime, models, jobId, ask, reached, egressCards, stepCards, bot } = await rig(t);
  await ask('fetch example.com', [
    curl(jobId, 'https://example.com'),
    curl(jobId, 'https://example.com'),
  ]);
  const cards = egressCards();
  assert.equal(cards.length, 1, 'one card for the host');
  assert.equal(
    stepCards().length,
    0,
    'the first step’s output marks the request, and the second still asks only for the host',
  );
  const [card] = cards as [Card];
  assert.equal(card.status, 'pending');
  assert.equal(card.payload.grantOnly, true);
  assert.deepEqual(card.payload.capabilityOffer!.scope, {
    hosts: ['example.com'],
    methods: ['GET', 'HEAD'],
  });
  assert.equal(card.payload.capabilityOffer!.dataClass, 'private');
  assert.deepEqual(
    card.payload.args,
    { action: { type: 'shell', command: 'curl https://example.com' } },
    'the card shows the step that met the refusal',
  );
  assert.ok(models.results[0]!.includes(card.id), 'the bot is told which card it waits on');
  assert.equal(reached.length, 0);

  assert.throws(
    () =>
      runtime.policy.decideCard(
        { id: card.id, fingerprint: card.fingerprint, decision: 'allow' },
        'owner',
      ),
    /only through a grant/,
  );
  assert.equal(runtime.policy.card(card.id)!.status, 'pending');
  const decided = runtime.policy.decideCard(
    {
      id: card.id,
      fingerprint: card.fingerprint,
      decision: 'allow',
      grant: true,
      expiry: '30d',
      scope: 'bot',
    },
    'owner',
  );
  assert.equal(decided!.status, 'applied', 'a grant settles the card: nothing is left to run once');
  const [grant] = runtime.policy.egressCapabilitiesFor('owner', bot.id);
  assert.deepEqual(grant!.scope.hosts, ['example.com']);

  await ask('fetch example.com again', [curl(jobId, 'https://example.com')]);
  assert.deepEqual(
    reached,
    ['example.com'],
    'the granted host is on the allowlist for the next step',
  );
  assert.equal(egressCards().length, 1, 'no new card once the host is granted');
});

test('opening a page on a site the computer cannot reach asks for the grant and never sends the step', async (t) => {
  const { runtime, jobId, ask, opened, egressCards, stepCards } = await rig(t);
  const open = (url: string): Call => [
    'cloud_action',
    { jobId, action: { type: 'browse', op: 'open', url } },
  ];
  await ask('open the page', [open('https://example.net/list')]);
  const [card] = egressCards() as [Card];
  assert.equal(card.payload.egressHost, 'example.net');
  assert.equal(card.payload.grantOnly, true);
  assert.equal(stepCards().length, 0, 'no card with a Run once that cannot open the site');
  assert.deepEqual(opened, [], 'the computer was not asked to open a page it would refuse');
  runtime.policy.decideCard(
    {
      id: card.id,
      fingerprint: card.fingerprint,
      decision: 'allow',
      grant: true,
      expiry: '30d',
      scope: 'bot',
    },
    'owner',
  );
  await ask('open the page again', [open('https://example.net/list')]);
  assert.deepEqual(opened, ['https://example.net/list']);
  assert.equal(egressCards().length, 1);
});

test('a host a page loads by itself raises no card, and the refusal is recorded', async (t) => {
  const { runtime, jobId, ask, opened, egressCards, stepCards, bot } = await rig(t);
  runtime.policy.grantCapability({
    account: 'owner',
    botId: bot.id,
    sink: 'net.read',
    scope: { hosts: ['example.net'], methods: ['GET', 'HEAD'] },
    dataClass: 'private',
    expiresAt: Date.now() + 60_000,
    createdBy: 'owner',
  });
  await ask('open the page', [
    [
      'cloud_action',
      { jobId, action: { type: 'browse', op: 'open', url: 'https://example.net/tracked' } },
    ],
  ]);
  assert.deepEqual(opened, ['https://example.net/tracked']);
  assert.equal(
    egressCards().length + stepCards().length,
    0,
    'the person did not ask for the tracker, so nothing asks them about it',
  );
  assert.equal(
    (
      runtime.store.db
        .prepare(
          "SELECT COUNT(*) AS n FROM egress_audit WHERE host='log.tracker.example' AND decision='blocked'",
        )
        .get() as { n: number }
    ).n,
    1,
    'Settings → Safety still shows it as Blocked',
  );
});

test('after Don’t allow the same request does not ask again, and a private address never asks', async (t) => {
  const { runtime, models, jobId, ask, egressCards } = await rig(t);
  await ask('fetch example.org', [curl(jobId, 'https://example.org')]);
  const [card] = egressCards() as [Card];
  runtime.policy.decideCard(
    { id: card.id, fingerprint: card.fingerprint, decision: 'deny' },
    'owner',
  );
  const rootRunId = card.payload.rootRunId!;
  assert.equal(
    runtime.policy.egressGrantCard({
      chatId: card.chatId,
      botId: card.payload.botId!,
      account: 'owner',
      principals: card.payload.principals!,
      rootRunId,
      host: 'example.org',
      deadline: Date.now() + 60_000,
    }),
    null,
  );

  await ask('reach the router', [curl(jobId, 'https://192.168.1.1')]);
  assert.equal(egressCards().length, 1, 'a private address has its own opt-in, not a card');
  assert.doesNotMatch(models.results.at(-1)!, /egressRefused/);
});
