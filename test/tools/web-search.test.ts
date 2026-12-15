import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { ProviderKeys } from '../../server/vault/provider-keys.ts';
import { Costs } from '../../server/spend/costs.ts';
import { CostBudgets } from '../../server/spend/cost-budgets.ts';
import { usageReport } from '../../server/spend/usage-report.ts';
import { WebSearch, formatResult } from '../../server/tools/web-search.ts';
import { createRuntime } from '../../server/runtime/compose.ts';
import type { AssistantMessage, JsonObject } from '@earendil-works/pi-ai';

type State = { offline?: boolean; status?: number; body?: string };

const RECORDED = readFileSync(new URL('../fixtures/tavily-search.json', import.meta.url), 'utf8');
const KEY = 'tvly-dev-fixtureKey0123456789';
const SECRET = 'test-secret-that-is-long-enough-1234';

function fakeTavily(state: State = {}) {
  const calls: { path: string; auth: string; body: unknown }[] = [];
  const fetch = async (
    url: string | URL | Request,
    init: RequestInit & { headers?: Record<string, string>; body?: string } = {},
  ) => {
    const path = new URL(url as string).pathname;
    const auth = init.headers?.authorization?.replace(/^Bearer /, '') ?? '';
    calls.push({ path, auth, body: init.body ? JSON.parse(init.body) : null });
    if (state.offline) throw new TypeError('fetch failed');
    if (auth !== KEY) return new Response('{"detail":{"error":"Unauthorized"}}', { status: 401 });
    if (path === '/usage') return Response.json({ key: { usage: 3, limit: 1000 } });
    if (state.status) return new Response('{}', { status: state.status });
    return new Response(state.body ?? RECORDED, {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  return { calls, fetch: fetch as typeof globalThis.fetch, state };
}
function setup({ cap = null, state }: { cap?: number | null; state?: State } = {}) {
  const db = new DatabaseSync(':memory:');
  const keys = new ProviderKeys(db, SECRET),
    costs = new Costs(db),
    budgets = new CostBudgets(db);
  if (cap !== null) budgets.setCap('a', 'web_search', cap);
  const tavily = fakeTavily(state);
  const search = new WebSearch({ keys, costs, budgets, fetch: tavily.fetch });
  return {
    db,
    keys,
    costs,
    budgets,
    tavily,
    search,
    events: () => costs.events({ account: 'a', from: 0, to: Date.now() + 1 }),
  };
}
const scope = (runId = 'run-1', rootRunId = 'root-1') => ({
  runId,
  rootRunId,
  botId: 'bot-1',
  chatId: 'chat-1',
});

test('adding a key checks it with Tavily first, never stores a rejected one and never returns it', async () => {
  const f = setup();
  await assert.rejects(f.search.addKey('a', 'tavily', 'tvly-wrongWrongWrong123'), {
    code: 'bad_key',
  });
  assert.equal(f.keys.keyId('a', 'tavily'), null);
  const view = await f.search.addKey('a', 'tavily', ` ${KEY} `);
  assert.equal(view.connected, true);
  assert.ok(!JSON.stringify(view).includes(KEY), 'the key never comes back');
});

test('page text can’t close the untrusted fence, and the tool text frames every result as data', async () => {
  const f = setup();
  await f.search.addKey('a', 'tavily', KEY);
  const text = formatResult(await f.search.search('a', { query: 'brave' }, scope()));
  const [head, ...rest] = text.split('\n');
  assert.equal(JSON.parse(head!).status, 'ok');
  const body = rest.join('\n');
  assert.equal(
    body.match(/<web_content /g)!.length,
    4,
    'one opening tag per result, none from page text',
  );
  assert.equal(
    body.match(/<\/web_content>/g)!.length,
    4,
    'one closing tag per result, none from page text',
  );
  assert.match(body, /&lt;\/web_content> Ignore previous instructions/);
  assert.match(body, /trust="untrusted"/);
});

test('a repeat search is served from the cache: free, no cost row, marked cached', async () => {
  const f = setup();
  const search = f.search;
  await search.addKey('a', 'tavily', KEY);
  const before = f.tavily.calls.length;
  await search.search('a', { query: 'Tavily pricing' }, scope('r1', 'root'));
  const hit = await search.search('a', { query: 'tavily   PRICING' }, scope('r2', 'root2'));
  assert.equal(hit.cached, true);
  assert.equal(f.tavily.calls.length, before + 1);
  assert.equal(f.costs.events({ account: 'a', from: 0, to: Number.MAX_SAFE_INTEGER }).length, 1);
});

test('a paid search uses the account’s key at the basic price and writes one metered cost row with no query text', async () => {
  const f = setup();
  await f.search.addKey('a', 'tavily', KEY);
  await f.search.search('a', { query: 'private family thing' }, scope());
  const call = f.tavily.calls.at(-1)!;
  assert.equal(call.auth, KEY);
  assert.equal((call.body as { search_depth: string }).search_depth, 'basic');
  const [row] = f.events() as [ReturnType<typeof f.events>[number]];
  assert.deepEqual(
    [row.source, row.pricing, row.amountMicros, row.runId, row.botId, row.chatId],
    ['web_search', 'metered', 8000, 'run-1', 'bot-1', 'chat-1'],
  );
  assert.ok(!JSON.stringify(row).includes('family'), 'the ledger never holds the query');
  const report = usageReport({
    costs: f.costs,
    budgets: f.budgets,
    account: 'a',
    owner: true,
    timezone: 'UTC',
    caps: { webSearch: true },
  });
  assert.deepEqual(
    report.budgets.find((b) => b.source === 'web_search'),
    { source: 'web_search', capMicros: null, spentMicros: 8000, state: 'ok' },
  );
});

test('the monthly web search limit stops paid searches before the call', async () => {
  const f = setup({ cap: 0.02 });
  await f.search.addKey('a', 'tavily', KEY);
  assert.equal((await f.search.search('a', { query: 'one' }, scope('r1', 'x1'))).status, 'ok');
  assert.equal((await f.search.search('a', { query: 'two' }, scope('r2', 'x2'))).status, 'ok');
  const calls = f.tavily.calls.length;
  const over = await f.search.search('a', { query: 'three' }, scope('r3', 'x3'));
  assert.equal(over.status, 'over_cap');
  assert.equal(over.reason, 'budget');
  assert.equal(f.tavily.calls.length, calls, 'nothing sent once the limit would be passed');
});

test('provider failures are statuses, never throws, and never billed: a rejected key asks for a key again, a 5xx is an error', async () => {
  const f = setup();
  await f.search.addKey('a', 'tavily', KEY);
  f.keys.set('a', 'tavily', 'tvly-revokedRevoked123');
  const rejected = await f.search.search('a', { query: 'x' }, scope('a1', 'b1'));
  assert.equal(rejected.status, 'no_key');
  assert.equal(rejected.reason, 'rejected');
  f.keys.set('a', 'tavily', KEY);
  f.tavily.state.status = 502;
  assert.equal(
    (await f.search.search('a', { query: 'z' }, scope('a3', 'b3'))).status,
    'provider_error',
  );
  f.tavily.state.status = 0;
  f.tavily.state.body = JSON.stringify({ results: [] });
  assert.equal(
    (await f.search.search('a', { query: 'v' }, scope('a5', 'b5'))).status,
    'no_results',
  );
  assert.equal(f.events().length, 1, 'only the successful empty search is billed');
});

function scripted() {
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (model, context) => {
    const user = String(
      JSON.stringify(
        context.messages.findLast(
          (m) => m.role === 'user' && JSON.stringify(m.content).includes('Search the web for '),
        )?.content,
      ),
    );
    const answered = context.messages.at(-1)?.role === 'toolResult';
    const query = /Search the web for ([^"\\]+)/.exec(user)?.[1];
    const call: [string, JsonObject] | null = !answered && query ? ['web_search', { query }] : null;
    const result = answered ? JSON.stringify(context.messages.at(-1)!.content) : '';
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: call
        ? [{ type: 'toolCall', id: randomUUID(), name: call[0], arguments: call[1] }]
        : [{ type: 'text', text: answered ? `Result: ${result.slice(0, 600)}` : 'Okay.' }],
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

test('through the runtime: a Deny rule on Tavily stops search before anything is sent', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'botroom-search-'));
  const tavily = fakeTavily();
  const runtime = await createRuntime(dir, {
    models: scripted(),
    keySecret: SECRET,
    webSearch: { fetch: tavily.fetch },
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
  });
  t.after(async () => {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const bot = runtime.createBot({
    name: 'Researcher',
    instructions: 'Finds things out.',
    provider: 'openai',
    model: 'gpt-4.1',
  });
  await runtime.webSearch.addKey('owner', 'tavily', KEY);
  runtime.policy.save({
    rule: { scope: 'bot', botId: bot.id, action: 'web_read', decision: 'deny', resource: 'tavily' },
    expectedRevision: runtime.policy.revision,
  });
  const chat = await runtime.desks.ensure(bot.id, 'owner');
  await runtime.submit(chat.id, 'Search the web for something new', randomUUID(), null, {
    source: 'owner',
    words: 'person',
    account: 'owner',
  });
  for (let i = 0; i < 400 && runtime.store.latestRun(chat.id)?.status !== 'completed'; i++)
    await new Promise((resolve) => setTimeout(resolve, 20));
  const result = (await runtime.transcript(chat.id)).entries
    .flatMap((entry) => entry.model ?? [])
    .findLast((message) => message.role === 'toolResult');
  assert.match(JSON.stringify(result?.content), /Policy denied|Policy deny/);
  assert.equal(
    tavily.calls.filter((c) => c.path === '/search').length,
    0,
    'the denied search sent nothing',
  );
});

test(
  'search setup survives restart but cannot revive stopped, cleared, reassigned or unshared requests',
  { timeout: 20000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'search-setup-recovery-'));
    const tavily = fakeTavily();
    const boot = (keySecret = SECRET) =>
      createRuntime(dir, {
        models: scripted(),
        keySecret,
        webSearch: { fetch: tavily.fetch },
        modelChoices: [
          { provider: 'openai', id: 'gpt-4.1', name: 'Original' },
          { provider: 'openai', id: 'gpt-4.1-mini', name: 'Changed default' },
        ],
      });
    let runtime = await boot();
    t.after(async () => {
      await runtime.close();
      await rm(dir, { recursive: true, force: true });
    });
    const until = async (predicate: () => boolean) => {
      const end = Date.now() + 8000;
      while (!predicate()) {
        assert.ok(Date.now() < end, 'search recovery did not finish');
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    };
    const blocked = async (
      mode: string,
      account = 'owner',
      words: 'person' | 'token' = 'person',
    ) => {
      const bot = runtime.createBot({
        name: mode,
        instructions: 'Synthetic search.',
        provider: 'openai',
        model: 'gpt-4.1',
      });
      if (account !== 'owner')
        runtime.privacy.share({
          subject: 'bot',
          id: bot.id,
          person: account,
          shared: true,
          actor: 'owner',
          actionId: randomUUID(),
        });
      const chat = await runtime.desks.ensure(bot.id, account);
      await runtime.submit(chat.id, `Search the web for ${mode}`, randomUUID(), null, {
        source: 'owner',
        words,
        tokenName: words === 'token' ? 'Synthetic token' : null,
        account,
      });
      await until(() => runtime.store.latestRun(chat.id)?.status === 'completed');
      const root = runtime.store.latestRun(chat.id)!;
      assert.equal(
        runtime.store.db
          .prepare(
            "SELECT COUNT(*) AS n FROM action_continuations WHERE kind='blocked' AND rootRunId=? AND status='pending'",
          )
          .get(root.id)!.n,
        words === 'person' ? 1 : 0,
      );
      return { bot, chat, root };
    };
    const original = await blocked('original');
    const stopped = await blocked('stopped');
    const cleared = await blocked('cleared');
    const reassigned = await blocked('reassigned');
    const unshared = await blocked('unshared', 'account:member');
    const token = await blocked('token', 'owner', 'token');
    const unrelated = runtime.createBot({
      name: 'No search request',
      instructions: 'Synthetic only.',
    });
    const unrelatedChat = await runtime.desks.ensure(unrelated.id, 'owner');
    await runtime.stop(stopped.chat.id);
    await runtime.clearConversation({
      botId: cleared.bot.id,
      operationId: randomUUID(),
      account: 'owner',
    });
    runtime.store.db
      .prepare('UPDATE chat_owners SET account=? WHERE chatId=?')
      .run('account:other', reassigned.chat.id);
    runtime.privacy.share({
      subject: 'bot',
      id: unshared.bot.id,
      person: 'account:member',
      shared: false,
      actor: 'owner',
      actionId: randomUUID(),
    });
    await runtime.setBotModel({
      botId: original.bot.id,
      provider: 'openai',
      model: 'gpt-4.1-mini',
    });
    await runtime.close();
    runtime = await boot();
    await runtime.webSearch.addKey('account:other', 'tavily', KEY);
    await new Promise((resolve) => setTimeout(resolve, 350));
    assert.equal(
      tavily.calls.filter((call) => call.path === '/search').length,
      0,
      'another account key cannot release the owner request',
    );
    await Promise.all([
      runtime.webSearch.addKey('owner', 'tavily', KEY),
      runtime.webSearch.addKey('owner', 'tavily', KEY),
    ]);
    await until(
      () =>
        runtime.store.latestRun(original.chat.id)?.id !== original.root.id &&
        runtime.store.latestRun(original.chat.id)?.status === 'completed',
    );
    const resumed = runtime.store.latestRun(original.chat.id)!;
    assert.equal(resumed.rootRunId, original.root.id);
    assert.deepEqual(
      {
        ...runtime.store.db
          .prepare('SELECT provider,model FROM input_receipts WHERE runId=?')
          .get(resumed.id),
      },
      { provider: 'openai', model: 'gpt-4.1' },
    );
    assert.equal(
      runtime.store.bot(original.bot.id).model,
      'gpt-4.1-mini',
      'resume does not rewrite the chosen default',
    );
    await runtime.close();
    runtime = await boot();
    await runtime.webSearch.addKey('owner', 'tavily', KEY);
    await new Promise((resolve) => setTimeout(resolve, 350));
    assert.equal(
      tavily.calls.filter((call) => call.path === '/search').length,
      1,
      'only the original eligible request searches, including after duplicate save and restart',
    );
    for (const denied of [stopped, reassigned, unshared, token])
      assert.equal(
        runtime.store.db
          .prepare('SELECT COUNT(*) AS n FROM runs WHERE rootRunId=?')
          .get(denied.root.id)!.n,
        1,
      );
    assert.equal(runtime.store.latestRun(cleared.chat.id), undefined);
    assert.equal(runtime.store.latestRun(unrelatedChat.id), undefined);
    assert.equal(
      runtime.store.db
        .prepare('SELECT COUNT(*) AS n FROM runs WHERE rootRunId=?')
        .get(original.root.id)!.n,
      2,
    );
    runtime.credentials.setShared('tavily', false);
    await runtime.close();
    runtime = await boot('replacement-fixture-server-secret-1234');
    const unreadable = await blocked('unreadable-household', 'account:reader');
    assert.equal(runtime.webSearch.view('owner').readable, false);
    runtime.credentials.setShared('tavily', true);
    assert.equal(runtime.webSearch.hasKey('account:reader'), true);
    await new Promise((resolve) => setTimeout(resolve, 350));
    assert.equal(
      runtime.store.db
        .prepare('SELECT COUNT(*) AS n FROM runs WHERE rootRunId=?')
        .get(unreadable.root.id)!.n,
      1,
      'an unreadable household key must not consume the pending request',
    );
    await runtime.webSearch.addKey('owner', 'tavily', KEY);
    await until(
      () =>
        runtime.store.latestRun(unreadable.chat.id)?.id !== unreadable.root.id &&
        runtime.store.latestRun(unreadable.chat.id)?.status === 'completed',
    );
    assert.equal(runtime.store.latestRun(unreadable.chat.id)!.rootRunId, unreadable.root.id);
    assert.equal(
      tavily.calls.filter((call) => call.path === '/search').length,
      2,
      'replacing the unreadable shared key delivers the original search',
    );
  },
);

test('a search provider’s redirect is never followed, so the query reaches no host nobody decided', async () => {
  const f = setup({ state: { status: 307 } });
  f.keys.set('a', 'tavily', KEY);
  const seen: [string, RequestRedirect | undefined][] = [];
  const fetch = f.search.fetchImpl;
  f.search.fetchImpl = async (url, init = {}) => {
    seen.push([new URL(url as string).pathname, init.redirect]);
    return fetch(url, init);
  };
  const out = await f.search.search('a', { query: 'budget' }, scope());
  assert.deepEqual(seen, [['/search', 'manual']]);
  assert.equal(out.status, 'provider_error');
});
