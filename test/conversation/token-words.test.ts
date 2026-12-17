import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { openrouterProvider } from '@earendil-works/pi-ai/providers/openrouter';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { lineOrigin } from '../../server/policy/task-card.ts';
import { fakeOpenRouter, KEY_A } from '../support/openrouter-fixture.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { AssistantMessage, JsonObject } from '@earendil-works/pi-ai';

import type { SubmitOptions } from '../../server/conversation/index.ts';
import type { Access } from '../../server/access/index.ts';
import type { TaskLine } from '../../server/policy/index.ts';
import type { RuntimeOptions } from '../../server/runtime/compose.ts';

type ToolStep = [name: string, args: JsonObject];
type Harness = Awaited<ReturnType<typeof build>>;
type RowContext = Awaited<ReturnType<Harness['chatOf']>> & {
  name?: () => string;
  proposal?: { id?: string; constraint?: { id: string } };
  root?: string;
};
type Row = {
  rule: string;
  text: string;
  call: ToolStep | null;
  setup?: (h: Harness, ctx: RowContext) => void;
  state: (h: Harness, ctx: RowContext) => unknown;
  person: unknown;
  token: unknown;
};

const SONNET = 'anthropic/claude-sonnet-5.5';
const SUBSCRIPTION: NonNullable<RuntimeOptions['modelChoices']>[number] = {
  provider: 'openai',
  id: 'gpt-4.1',
  name: 'Scripted subscription',
  input: ['text', 'image'],
};

function scripted(plans: Map<string, ToolStep[]>) {
  const models = createModels();
  models.setProvider(openaiProvider());
  models.setProvider(openrouterProvider());
  models.streamSimple = (model, context) => {
    const last = context.messages.findLastIndex((message) => message.role === 'user');
    const input = JSON.stringify(context.messages[last]?.content);
    const results = context.messages
      .slice(last + 1)
      .filter((message) => message.role === 'toolResult');
    const plan = [...plans.entries()].find(([key]) => input.includes(key))?.[1] ?? [];
    const call = plan[results.length];
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: call
        ? [{ type: 'toolCall', id: randomUUID(), name: call[0], arguments: call[1] }]
        : [{ type: 'text', text: 'Done.' }],
      stopReason: call ? 'toolUse' : 'stop',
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
  return models;
}

let shared: ReturnType<typeof build> | null = null;
const cleanups: (() => Promise<void>)[] = [];
after(async () => {
  for (const cleanup of cleanups) await cleanup();
});
const fixture = () => (shared ??= build());
async function build() {
  const plans = new Map<string, ToolStep[]>(),
    dir = await mkdtemp(join(tmpdir(), 'botroom-token-words-'));
  const runtime = await createRuntime(dir, {
    models: scripted(plans),
    modelChoices: [SUBSCRIPTION],
    keySecret: 'test-secret-that-is-long-enough-1234',
    openrouter: { fetch: fakeOpenRouter().fetch },
  });
  const access = fake<Access>({
    identity: async () => ({ accountId: 'bk', context: 'ctx', owner: true }),
  });
  const server = createHttpServer(runtime, { access, publicOrigin: 'http://127.0.0.1' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  cleanups.push(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const key = await fetch(`${base}/api/v1/providers/openrouter/key`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key: KEY_A }),
  });
  assert.equal(key.status, 200);
  const say = async (chatId: string, text: string, words: NonNullable<SubmitOptions['words']>) => {
    const options = words === 'token' ? { words, tokenName: 'my curl script' } : { words };
    const submission = await runtime.submit(chatId, text, randomUUID(), null, {
      source: 'owner',
      account: 'owner',
      ...options,
    });
    await submission.wait(ctx);
    return runtime.store.latestRun(chatId)!.rootRunId;
  };
  const chatOf = async (name: string) => {
    const bot = runtime.createBot({ name: `${name} ${randomUUID().slice(0, 6)}` });
    return { bot, chat: await runtime.desks.ensure(bot.id, 'owner') };
  };
  return { runtime, plans, say, chatOf };
}

const ROWS: Row[] = [
  {
    rule: '1  given addresses and named hosts',
    text: 'Read https://example.org/menu and email sam@example.test',
    call: null,
    state: (h, ctx) => ({
      hosts: h.runtime.policy.given.ownerHosts(ctx.root!),
      recipients: h.runtime.policy.given.ownerRecipients(ctx.root!),
    }),
    person: { hosts: ['example.org'], recipients: ['sam@example.test'] },
    token: { hosts: [], recipients: [] },
  },
  {
    rule: "3  a setting change: a bot's rename",
    text: 'Please rename yourself',
    call: ['rename_self', { name: 'Butler' }],
    state: (_h, ctx) => (ctx.name!() === 'Butler' ? 'renamed' : 'kept'),
    person: 'renamed',
    token: 'kept',
  },
  {
    rule: '4  a pay-per-use model',
    text: 'Use the pay model',
    call: ['set_model', { provider: 'openrouter', id: SONNET }],
    state: (h, ctx) => h.runtime.preferences.chatModel(ctx.chat.id).effective.provider,
    person: 'openrouter',
    token: 'openai',
  },
  {
    rule: '5  keeping a constraint dream proposed',
    text: 'Keep that one',
    call: ['decide_constraint', { keep: true, id: '$PROPOSAL' }],
    setup: (h, ctx) => {
      ctx.proposal = h.runtime.constraints.addFromDream(
        ctx.bot.id,
        'owner',
        { text: 'Never email my boss', kind: 'do_not' },
        `effect-${randomUUID()}`,
      );
    },
    state: (h, ctx) => h.runtime.constraints.pending(ctx.chat.id, 'owner').length,
    person: 0,
    token: 1,
  },
  {
    rule: '6  an About you entry',
    text: "I'm vegetarian",
    call: ['remember_about_you', { text: 'Vegetarian', category: 'food', quote: "I'm vegetarian" }],
    state: (h, ctx) =>
      h.runtime.aboutYou.view('owner').entries.filter((entry) => entry.chatId === ctx.chat.id)
        .length,
    person: 1,
    token: 0,
  },
  {
    rule: '7  reminder consent',
    text: 'Remind me to call Sam every 30 minutes',
    call: null,
    state: (h, ctx) =>
      !!h.runtime.store.db
        .prepare('SELECT 1 FROM reminder_requests WHERE chatId=?')
        .get(ctx.chat.id),
    person: true,
    token: false,
  },
];

for (const row of ROWS) {
  test(`D-706 rule ${row.rule}: the person's words cause it, a token's message does not`, async (t) => {
    const h = await fixture();
    const outcome: Record<string, unknown> = {};
    for (const words of ['person', 'token'] as const) {
      const ctx: RowContext = await h.chatOf(`Helper ${words}`);
      ctx.name = () => h.runtime.store.bot(ctx.bot.id).name;
      row.setup?.(h, ctx);
      if (row.call) {
        const args = JSON.parse(
          JSON.stringify(row.call[1]).replace(
            '$PROPOSAL',
            String(ctx.proposal?.id ?? ctx.proposal?.constraint?.id ?? ''),
          ),
        );
        h.plans.set(row.text, [[row.call[0], args]]);
      }
      ctx.root = await h.say(ctx.chat.id, row.text, words);
      outcome[words] = row.state(h, ctx);
    }
    assert.deepEqual(outcome.person, row.person, "the control: the person's own words do this");
    assert.deepEqual(outcome.token, row.token, "a token's message does not");
  });
}

test('a task card line from a token\'s message reads "from a message sent with" the token, and never "you named it"', () => {
  const line: TaskLine = { sink: 'net.read', hosts: ['example.org'] };
  assert.equal(
    lineOrigin(line, { hosts: ['example.org'], recipients: [] }, { marked: false }),
    'named',
  );
  assert.equal(
    lineOrigin(
      line,
      { hosts: ['example.org'], recipients: [] },
      { marked: false, token: 'my curl script' },
    ),
    'token',
  );
});

test("whose words a request began with is recorded once and cannot be rewritten as the person's", async (t) => {
  const h = await fixture();
  const { chat } = await h.chatOf('Helper');
  const root = await h.say(chat.id, 'Remind me to stretch every 30 minutes', 'token');
  assert.equal(h.runtime.reminderRequests.tokenOf(root), 'my curl script');
  assert.deepEqual(h.runtime.reminderRequests.words(root), {
    words: 'token',
    tokenName: 'my curl script',
  });
  assert.throws(
    () =>
      h.runtime.reminderRequests.record(
        { id: root, chatId: chat.id },
        'Remind me to stretch every 30 minutes',
        'owner',
        { words: 'person' },
      ),
    /replayed request/,
  );
});

test('an owner input that does not say whose words it is is refused', async (t) => {
  const h = await fixture();
  const { chat } = await h.chatOf('Helper');
  await assert.rejects(
    h.runtime.submit(chat.id, 'Hello', randomUUID(), null, { source: 'owner', account: 'owner' }),
    /person or token/,
  );
  await assert.rejects(
    h.runtime.submit(chat.id, 'Hello', randomUUID(), null, {
      source: 'internal',
      account: 'owner',
      words: 'token',
      tokenName: 'x',
    }),
    /person or token/,
  );
});
