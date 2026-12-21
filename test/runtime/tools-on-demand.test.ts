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
import { getCurrentSystemMessage, getCurrentTools } from '@earendil-works/pi-ai/utils/transcript';
import { createRuntime } from '../../server/runtime/compose.ts';
import { FixtureComposio } from '../support/app-connections-fixture.ts';
import {
  CORE_TOOLS,
  DEFERRED_LINE_CHARS,
  deferredLine,
  TOOL_LOAD_LIMIT,
} from '../../server/runtime/core-tools.ts';
import { initiativeAllows } from '../../server/policy/index.ts';
import { createToolSearchTool } from '@earendil-works/pi-durable/tool-search';
import type { AssistantMessage, Context, JsonObject } from '@earendil-works/pi-ai';

type Seen = { found?: unknown; tools: string[]; section: string | null; system: string };
type Step = { name: string; arguments: JsonObject };

function scripted(steps: Step[], seen: Seen[], results: string[]) {
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = (model, context: Context) => {
    const head = getCurrentSystemMessage(context.messages) as {
      content?: string;
      sections?: Record<string, string>;
    } | null;
    seen.push({
      found: getCurrentTools(context.messages),
      tools: getCurrentTools(context.messages).map((tool) => tool.name),
      section: head?.sections?.deferred_tools ?? null,
      system: JSON.stringify({ content: head?.content, sections: head?.sections }),
    });
    const last = context.messages.findLastIndex((entry) => entry.role === 'user');
    const answered = context.messages
      .slice(last + 1)
      .filter((entry) => entry.role === 'toolResult');
    for (const result of answered.slice(results.length))
      results.push(JSON.stringify(result.content));
    const next = steps[answered.length];
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: next
        ? [{ type: 'toolCall', id: randomUUID(), name: next.name, arguments: next.arguments }]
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
  return models;
}

async function world(
  t: test.TestContext,
  mode: 'on' | 'off',
  steps: Step[],
  seen: Seen[],
  results: string[],
  broker?: FixtureComposio,
) {
  const dir = await mkdtemp(join(tmpdir(), 'tools-on-demand-'));
  const runtime = await createRuntime(dir, {
    models: scripted(steps, seen, results),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    keySecret: 'test-secret-that-is-long-enough-1234',
    toolsOnDemand: mode === 'on',
    appConnections: broker ? { broker } : undefined,
  });
  t.after(async () => {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  return runtime;
}

async function say(runtime: Awaited<ReturnType<typeof world>>, chatId: string, text: string) {
  await (
    await runtime.submit(chatId, text, randomUUID(), null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    })
  )
    .wait(ctx)
    .catch(() => {});
}

const named = (section: string | null) =>
  [...(section ?? '').matchAll(/^- ([a-z_0-9]+): /gm)].map((match) => match[1]!);

test('a deferred line is the first sentence and never longer than 120 characters', () => {
  assert.equal(deferredLine('List things.\nMore detail follows.'), 'List things.');
  assert.equal(deferredLine('One  spaced\n line'), 'One spaced line');
  const long = deferredLine(`${'word '.repeat(60)}end.`);
  assert.ok(long.length <= DEFERRED_LINE_CHARS && long.endsWith('…'));
});

test('a desk turn carries the core schemas and names the rest, and loading adds one tool without touching the prompt', async (t) => {
  const everything: Seen[] = [];
  const off = await world(t, 'off', [], everything, []);
  const offBot = off.createBot({ name: 'Plain' }, 'owner');
  await say(off, (await off.desks.ensure(offBot.id, 'owner')).id, 'hello');
  const registry = everything[0]!.tools.filter((name) => name !== 'tool_search').sort();
  assert.ok(registry.length > 60, 'with deferral off every tool carries its schema');

  const seen: Seen[] = [];
  const results: string[] = [];
  const on = await world(
    t,
    'on',
    [
      { name: 'tool_search', arguments: { query: 'weather forecast for a place', limit: 1 } },
      { name: 'gmail_send', arguments: {} },
    ],
    seen,
    results,
  );
  const bot = on.createBot({ name: 'Lean' }, 'owner');
  const desk = await on.desks.ensure(bot.id, 'owner');
  await say(on, desk.id, 'what is the weather');

  const [first, second, third] = seen as [Seen, Seen, Seen];
  assert.ok(CORE_TOOLS.has('cloud_acquire'));
  assert.ok(CORE_TOOLS.has('cloud_action'));
  assert.ok(CORE_TOOLS.has('cloud_release'));
  assert.deepEqual(
    first.tools.filter((name) => name !== 'tool_search').sort(),
    registry.filter((name) => CORE_TOOLS.has(name)),
    'only the core tools carry schemas',
  );
  assert.ok(first.tools.includes('tool_search'));
  const deferred = named(first.section);
  assert.deepEqual(
    [...deferred, ...first.tools.filter((name) => name !== 'tool_search')].sort(),
    registry,
    'names and schemas together are the tools a run has without deferral',
  );
  for (const line of (first.section ?? '').split('\n').filter((row) => row.startsWith('- ')))
    assert.ok(line.length - 2 <= 40 + DEFERRED_LINE_CHARS, `short line: ${line}`);

  assert.deepEqual(second.tools, [...first.tools, 'weather'], 'the load appends one tool');
  assert.equal(second.system, first.system, 'the system prompt is byte-identical after a load');
  assert.equal(third.system, first.system);
  assert.match(results[0]!, /Loaded 1 tool/);
  assert.match(results[1]!, /gmail_send/, 'a tool that was never loaded cannot be called');
  assert.match(results[1]!, /not available/);
});

test('only the connected account sees GitHub Actions on its desk with or without deferral', async (t) => {
  for (const mode of ['off', 'on'] as const) {
    const seen: Seen[] = [];
    const runtime = await world(t, mode, [], seen, [], new FixtureComposio());
    const apps = runtime.appConnections;
    await apps.change('owner', { action: 'connect', app: 'github' });
    await apps.change('owner', { action: 'check' });
    const optional = apps.hiddenTools(null);
    assert.equal(optional.length, 6);
    assert.ok(optional.includes('github_commit'));
    assert.ok(optional.every((name) => runtime.appGuide().tools.includes(name)));
    for (const account of ['owner', 'account:naledi']) {
      const bot = runtime.createBot(
        { name: account === 'owner' ? 'OwnerBot' : 'OtherBot' },
        account,
      );
      const desk = await runtime.desks.ensure(bot.id, account);
      const turn = await runtime.submit(desk.id, 'hello', randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account,
      });
      await turn.wait(ctx);
      const reply = seen.pop();
      assert.ok(reply, `Missing model request for ${account} with deferral ${mode}`);
      const tools = [...reply.tools, ...named(reply.section)];
      assert.ok(tools.includes('github_list_repos'));
      for (const name of optional) {
        assert.equal(tools.includes(name), account === 'owner', name);
        assert.equal(reply.system.includes(name), account === 'owner', name);
      }
    }
  }
});

test('a wake run keeps its own list: loading cannot add a tool the run was not given', async (t) => {
  const steps = [
    { name: 'tool_search', arguments: { query: 'send an email with gmail', limit: 8 } },
    { name: 'tool_search', arguments: { query: 'create a google sheet', limit: 8 } },
  ];
  const wakeWith = async (mode: 'on' | 'off') => {
    const seen: Seen[] = [];
    const results: string[] = [];
    const runtime = await world(t, mode, mode === 'on' ? steps : [], seen, results);
    const bot = runtime.createBot({ name: 'PA', instructions: 'Assistant.' }, 'owner');
    const desk = await runtime.desks.ensure(bot.id, 'owner');
    const seeded = runtime.store.beginRun(desk.id, 'seed', null)!;
    runtime.workItems.open(
      desk.id,
      'owner',
      {
        title: 'Check the portal',
        doneWhen: 'The portal was read',
        nextAction: 'Read it',
        nextActionAt: Date.now() - 1_000,
        authority: 'read',
      },
      { chatId: desk.id, account: 'owner', runId: seeded.id, stopEpoch: 0, taskId: 'seed-task' },
    );
    runtime.store.finishRun(seeded.id, 'completed');
    await runtime.wake.tick();
    const offered = runtime.store.db.prepare('SELECT tools FROM run_offered_tools').all() as {
      tools: string;
    }[];
    return { seen, results, offered: offered.map((row) => JSON.parse(row.tools) as string[]) };
  };
  const without = await wakeWith('off');
  const withDeferral = await wakeWith('on');

  assert.equal(withDeferral.offered.length, 1);
  assert.deepEqual(
    withDeferral.offered,
    without.offered,
    'the recorded list is the same with and without deferral',
  );
  const allowed = withDeferral.offered[0]!;
  assert.ok(allowed.length > 0 && allowed.every((name) => initiativeAllows(name)));
  assert.ok(!allowed.includes('tool_search'), 'tool_search is not a policy-listed tool');
  const [first] = withDeferral.seen as [Seen];
  const everything = (seen: Seen) => [
    ...seen.tools.filter((name) => name !== 'tool_search'),
    ...named(seen.section),
  ];
  assert.deepEqual(everything(first).sort(), allowed, 'names and schemas are the run list');
  assert.deepEqual(
    without.seen[0]!.tools.sort(),
    allowed,
    'without deferral the run is offered the same list',
  );
  for (const seen of withDeferral.seen)
    for (const outside of ['gmail_send', 'sheet_create', 'google_docs_create'])
      assert.ok(!everything(seen).includes(outside), `${outside} never appears`);
  const loadedNames = withDeferral.results.flatMap((text) =>
    [...text.matchAll(/- ([a-z_0-9]+):/g)].map((match) => match[1]!),
  );
  assert.ok(
    loadedNames.every((name) => allowed.includes(name)),
    'a load stays inside the list',
  );
  assert.ok(!loadedNames.includes('gmail_send'));
});

test('every deferred tool loads when searched by its own name', async (t) => {
  const everything: Seen[] = [];
  const runtime = await world(t, 'off', [], everything, []);
  const bot = runtime.createBot({ name: 'Plain' }, 'owner');
  await say(runtime, (await runtime.desks.ensure(bot.id, 'owner')).id, 'hello');
  const deferred = (
    everything[0]!.found as { name: string; description: string; parameters: unknown }[]
  ).filter((tool) => !CORE_TOOLS.has(tool.name) && tool.name !== 'tool_search');
  assert.ok(deferred.length > 50);
  const search = createToolSearchTool();
  const api = { agent: async () => ({ deferred }) } as unknown as Parameters<
    typeof search.execute
  >[1];
  for (const tool of deferred) {
    const answer = await search.execute({ query: tool.name, limit: TOOL_LOAD_LIMIT }, api, ctx);
    const loaded = (answer.details as { loaded: string[] }).loaded;
    assert.ok(loaded.includes(tool.name), `${tool.name} is among the first matches for its name`);
  }
});
