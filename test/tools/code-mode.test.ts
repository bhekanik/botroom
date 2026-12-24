import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createRuntime } from '../../server/runtime/compose.ts';
import {
  RoutineScriptStore,
  runCodeMode,
  validateRoutineScriptName,
  validateRoutineScriptSyntax,
} from '../../server/tools/index.ts';
import { codeModeCallable, initiativeAllows, toolEffect } from '../../server/policy/index.ts';
import { formatToolStatus } from '../../server/bots/index.ts';
import { fake } from '../support/fake.ts';
import type { AssistantMessage, Context } from '@earendil-works/pi-ai';
import type { RuntimeOptions } from '../../server/runtime/compose.ts';
import type { ScriptedCall } from '../support/run-tools-fixture.ts';

function memoryDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE bots (id TEXT PRIMARY KEY);');
  db.prepare('INSERT INTO bots (id) VALUES (?)').run('bot-1');
  db.prepare('INSERT INTO bots (id) VALUES (?)').run('bot-2');
  return db;
}

function scripted(plans: ScriptedCall[][], contexts: Context[]) {
  const models = createModels();
  models.setProvider(openaiProvider());
  let turnIndex = 0;
  let calls = 0;
  models.streamSimple = (model, context) => {
    contexts.push(context);
    const plan = plans[turnIndex] ?? [];
    const resultsInTurn = context.messages
      .slice(context.messages.findLastIndex((m) => m.role === 'user') + 1)
      .filter((m) => m.role === 'toolResult').length;
    const next = plan[resultsInTurn];
    if (!next) turnIndex += 1;
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: next
        ? [{ type: 'toolCall', id: `cm-${++calls}`, name: next[0], arguments: next[1] }]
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

function toolResultsFrom(
  context: Context,
): { toolName: string; parsed: Record<string, unknown> }[] {
  return context.messages
    .filter((m) => m.role === 'toolResult')
    .map((m) => {
      const raw = (m.content as { type: string; text?: string }[])
        .filter((part) => part.type === 'text')
        .map((part) => part.text ?? '')
        .join('\n')
        .trim();
      const firstLine = raw
        .split('\n')
        .map((line) => line.trim())
        .find((line) => line.startsWith('{'));
      return {
        toolName: (m as { toolName: string }).toolName,
        parsed: JSON.parse(firstLine ?? raw) as Record<string, unknown>,
      };
    });
}

test('RoutineScriptStore saves, versions, persists state, tracks runs, and cascades on bot delete', () => {
  const db = memoryDb();
  let now = 1_000;
  const store = new RoutineScriptStore(db, { now: () => (now += 100) });

  assert.throws(() => validateRoutineScriptName('Bad Name!'), /lowercase letters/);
  assert.throws(() => validateRoutineScriptSyntax('return {{{'), /syntax error/i);

  const v1 = store.save('bot-1', 'owner', {
    name: 'daily-brief',
    description: 'Gather weather and math summary',
    code: 'return { ok: true, count: input.n ?? 1 };',
    inputExample: { n: 3 },
  });
  assert.equal(v1.version, 1);
  assert.equal(v1.hasState, false);
  assert.deepEqual(v1.inputExample, { n: 3 });

  const sameCode = store.save('bot-1', 'owner', {
    name: 'daily-brief',
    description: 'Updated description only',
    code: 'return { ok: true, count: input.n ?? 1 };',
  });
  assert.equal(sameCode.version, 1);
  assert.equal(sameCode.description, 'Updated description only');

  const v2 = store.save('bot-1', 'owner', {
    name: 'daily-brief',
    description: 'Gather weather and math summary v2',
    code: 'return { ok: true, count: (input.n ?? 1) + 1 };',
  });
  assert.equal(v2.version, 2);

  const run1 = store.recordRun('bot-1', 'owner', 'daily-brief', {
    status: 'ok',
    durationMs: 120,
    nextState: { cursor: 'msg-42', seen: ['a', 'b'] },
  });
  assert.equal(run1.stateSaved, true);
  assert.equal(run1.failureCount, 0);

  const loaded = store.get('bot-1', 'owner', 'daily-brief');
  assert.equal(loaded?.runCount, 1);
  assert.equal(loaded?.successCount, 1);
  assert.equal(loaded?.failureCount, 0);
  assert.equal(loaded?.lastStatus, 'ok');
  assert.deepEqual(loaded?.state, { cursor: 'msg-42', seen: ['a', 'b'] });

  const run2 = store.recordRun('bot-1', 'owner', 'daily-brief', {
    status: 'error',
    durationMs: 45,
    error: 'Missing price field',
  });
  assert.equal(run2.failureCount, 1);
  assert.equal(store.get('bot-1', 'owner', 'daily-brief')?.lastError, 'Missing price field');

  const reset = store.save('bot-1', 'owner', {
    name: 'daily-brief',
    description: 'Reset state',
    code: 'return { ok: true };',
    resetState: true,
  });
  assert.equal(reset.version, 3);
  assert.equal(reset.state, null);

  assert.equal(store.list('bot-2', 'owner').length, 0);
  assert.equal(store.promptIndex('bot-1', 'owner').length, 1);

  db.prepare('DELETE FROM bots WHERE id=?').run('bot-1');
  assert.equal(store.list('bot-1', 'owner').length, 0);
  db.close();
});

test('runCodeMode runs isolated JS with tool RPC, parallel fan-out, and sandbox boundaries', async () => {
  const calls: { name: string; args: Record<string, unknown>; index: number }[] = [];
  const res = await runCodeMode({
    code: `
      const [a, b] = await Promise.all([
        tools.double({ value: input.start }),
        tools.call('double', { value: (state?.last ?? 0) + 5 }),
      ]);
      log('computed', a.result, b.result);
      return {
        sum: a.result + b.result,
        available: tools.list(),
        nextState: { last: b.result },
      };
    `,
    input: { start: 4 },
    state: { last: 10 },
    tools: [{ name: 'double', description: 'Double a number.', parameters: {} }],
    callTool: async (name, args, index) => {
      calls.push({ name, args, index });
      return { ok: true, value: { result: Number(args.value) * 2 } };
    },
  });

  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.toolCalls, 2);
  assert.deepEqual(res.logs, ['computed 8 30']);
  assert.deepEqual(res.result, {
    sum: 38,
    available: ['double'],
    nextState: { last: 30 },
  });
  assert.equal(calls.length, 2);

  const blockedEval = await runCodeMode({
    code: `return (() => {}).constructor('return 1')();`,
    tools: [],
    callTool: async () => ({ ok: true, value: null }),
  });
  assert.equal(blockedEval.ok, false);
  if (!blockedEval.ok) assert.match(blockedEval.error, /Code generation|EvalError/i);

  const blockedHostCtor = await runCodeMode({
    code: `return tools.call.constructor('return process')();`,
    tools: [],
    callTool: async () => ({ ok: true, value: null }),
  });
  assert.equal(blockedHostCtor.ok, false);
  if (!blockedHostCtor.ok) assert.match(blockedHostCtor.error, /Code generation|EvalError/i);

  const noProcess = await runCodeMode({
    code: `return typeof process === 'undefined' && typeof fetch === 'undefined';`,
    tools: [],
    callTool: async () => ({ ok: true, value: null }),
  });
  assert.equal(noProcess.ok, true);
  if (noProcess.ok) assert.equal(noProcess.result, true);

  const timedOut = await runCodeMode({
    code: `while (true) {}`,
    timeoutMs: 1_000,
    tools: [],
    callTool: async () => ({ ok: true, value: null }),
  });
  assert.equal(timedOut.ok, false);
  if (!timedOut.ok) assert.match(timedOut.error, /timed out/i);

  const capped = await runCodeMode({
    code: `
      for (let i = 0; i < 4; i++) await tools.ping({ i });
      return { ok: true };
    `,
    maxToolCalls: 2,
    tools: [{ name: 'ping', description: 'Ping', parameters: {} }],
    callTool: async () => ({ ok: true, value: { pong: true } }),
  });
  assert.equal(capped.ok, false);
  if (!capped.ok) assert.match(capped.error, /Tool call limit/i);

  const approvalAbort = await runCodeMode({
    code: `
      await tools.gated({});
      return { shouldNotReach: true };
    `,
    tools: [{ name: 'gated', description: 'Gated', parameters: {} }],
    callTool: async () => ({
      ok: false,
      error: 'Approval needed',
      abort: {
        status: 'needs_owner_approval',
        tool: 'gated',
        cardId: 'card-9',
        reason: 'Needs confirmation',
        notice: 'Approve in chat.',
      },
    }),
  });
  assert.equal(approvalAbort.ok, false);
  if (!approvalAbort.ok) {
    assert.equal(approvalAbort.status, 'needs_owner_approval');
    assert.equal(approvalAbort.cardId, 'card-9');
    assert.equal(approvalAbort.tool, 'gated');
  }
});

test('codeModeCallable and toolEffect enforce read-vs-write boundaries and initiative allowance', () => {
  assert.equal(initiativeAllows('code_mode'), true);
  assert.deepEqual(toolEffect('code_mode', { action: 'run' }), {
    action: 'inspect',
    resource: 'code_mode',
  });
  assert.deepEqual(toolEffect('code_mode', { action: 'save' }), {
    action: 'memory',
    resource: 'code_mode',
  });
  assert.deepEqual(toolEffect('code_mode', { action: 'signal' }), {
    action: 'memory',
    resource: 'code_mode',
  });
  assert.deepEqual(toolEffect('code_mode', { action: 'delete' }), {
    action: 'memory',
    resource: 'code_mode',
  });

  for (const allowed of [
    'calculate',
    'datetime',
    'weather',
    'web_search',
    'web_read',
    'mail_search',
    'mail_read',
    'calendar_read',
    'apple_health',
    'knowledge_search',
    'github_list_pull_requests',
  ]) {
    assert.equal(codeModeCallable(allowed), true, `${allowed} should be callable in code_mode`);
  }
  assert.equal(codeModeCallable('home_assistant', { action: 'states' }), true);
  assert.equal(codeModeCallable('home_assistant', { action: 'call' }), false);

  for (const blocked of [
    'code_mode',
    'ask_user',
    'gmail_send',
    'slack_send_message',
    'computer_run',
    'workspace_file',
    'cloud_action',
    'propose_schedule',
    'manage_schedule',
    'remember',
    'sheet_create',
    'publish_page',
    'run_outcome',
  ]) {
    assert.equal(codeModeCallable(blocked), false, `${blocked} must stay direct-only`);
  }

  assert.equal(
    formatToolStatus('code_mode', { action: 'run', name: 'morning-check' }),
    'Running routine script “morning-check”',
  );
  assert.equal(
    formatToolStatus('code_mode', { action: 'save', name: 'morning-check' }),
    'Saving routine script “morning-check”',
  );
  assert.equal(
    formatToolStatus('code_mode', { action: 'signal', name: 'morning-check' }),
    'Answering routine script “morning-check”',
  );
  assert.equal(formatToolStatus('code_mode', { action: 'list' }), 'Checking saved routine scripts');
});

test(
  'code_mode executes end to end in Botroom runtime with saved state, direct-only blocking, skill loading, and prompt index',
  { timeout: 30_000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'botroom-code-mode-'));
    const contexts: Context[] = [];
    const runtime = await createRuntime(dir, {
      models: scripted(
        [
          [
            ['skill_load', { id: 'routine-scripts' }],
            ['code_mode', { action: 'tools', filter: 'calc' }],
            [
              'code_mode',
              {
                action: 'save',
                name: 'running-total',
                description: 'Add input.add to saved total using calculate',
                code: `
                  const prev = state?.total ?? 0;
                  const calc = await tools.calculate({ expression: prev + ' + ' + input.add });
                  const now = await tools.datetime({});
                  return {
                    total: Number(calc.result),
                    hasTime: typeof now.now?.iso === 'string',
                    nextState: { total: Number(calc.result) },
                  };
                `,
              },
            ],
            ['code_mode', { action: 'run', name: 'running-total', input: { add: 10 } }],
            ['code_mode', { action: 'run', name: 'running-total', input: { add: 15 } }],
            [
              'code_mode',
              {
                action: 'run',
                code: `await tools.remember({ title: 'x', text: 'y', kind: 'fact' }); return { ok: true };`,
              },
            ],
          ],
          [['code_mode', { action: 'list' }]],
        ],
        contexts,
      ),
      modelChoices: [
        fake<NonNullable<RuntimeOptions['modelChoices']>[number]>({
          provider: 'openai',
          id: 'gpt-4.1',
        }),
      ],
    });
    t.after(async () => {
      await runtime.close();
      await rm(dir, { recursive: true, force: true });
    });

    const bot = runtime.createBot({
      name: 'RoutineBot',
      instructions: 'Automate recurring checks.',
    });
    const chat = await runtime.createChat(bot.id, 'Routines');

    const turn1 = await runtime.submit(
      chat.id,
      'Build and run my running-total routine.',
      'req-cm-turn-1',
    );
    await turn1.wait(ctx);

    const turn1Results = toolResultsFrom(contexts.at(-1)!);
    assert.equal(turn1Results.length, 6);

    assert.equal(turn1Results[0]!.toolName, 'skill_load');
    assert.equal(turn1Results[0]!.parsed.id, 'routine-scripts');

    assert.equal(turn1Results[1]!.toolName, 'code_mode');
    assert.ok(
      (turn1Results[1]!.parsed.tools as { name: string }[]).some(
        (entry) => entry.name === 'calculate',
      ),
    );

    assert.equal(turn1Results[2]!.toolName, 'code_mode');
    assert.equal(turn1Results[2]!.parsed.saved, true);
    assert.equal(turn1Results[2]!.parsed.version, 1);

    assert.equal(turn1Results[3]!.toolName, 'code_mode');
    assert.equal(turn1Results[3]!.parsed.ok, true);
    assert.equal(turn1Results[3]!.parsed.stateSaved, true);
    assert.equal(turn1Results[3]!.parsed.toolCalls, 2);
    assert.deepEqual(turn1Results[3]!.parsed.result, { total: 10, hasTime: true });

    assert.equal(turn1Results[4]!.toolName, 'code_mode');
    assert.equal(turn1Results[4]!.parsed.ok, true);
    assert.equal(turn1Results[4]!.parsed.stateSaved, true);
    assert.deepEqual(turn1Results[4]!.parsed.result, { total: 25, hasTime: true });

    assert.equal(turn1Results[5]!.toolName, 'code_mode');
    assert.equal(turn1Results[5]!.parsed.ok, false);
    assert.match(String(turn1Results[5]!.parsed.error), /direct-only/i);

    const beforeTurn2 = contexts.length;
    const turn2 = await runtime.submit(chat.id, 'List my routine scripts.', 'req-cm-turn-2');
    await turn2.wait(ctx);

    const turn2ContextJson = JSON.stringify(contexts[beforeTurn2]);
    assert.match(turn2ContextJson, /Code mode:/);
    assert.match(turn2ContextJson, /Saved routine scripts:.*running-total/);

    const turn2Results = toolResultsFrom(contexts.at(-1)!);
    const listResult = turn2Results.at(-1)!;
    assert.equal(listResult.toolName, 'code_mode');
    assert.equal(listResult.parsed.count, 1);
    const listed = (
      listResult.parsed.scripts as { name: string; runCount: number; hasState: boolean }[]
    )[0]!;
    assert.equal(listed.name, 'running-total');
    assert.equal(listed.runCount, 2);
    assert.equal(listed.hasState, true);
  },
);
