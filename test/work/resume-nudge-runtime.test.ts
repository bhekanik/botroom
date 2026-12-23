import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import type { Context } from '@earendil-works/chord/context';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { ScriptedCall } from '../support/run-tools-fixture.ts';

type Request = { kind: 'task' | 'side' | 'nudge' | 'other'; at: number; input: string };

const ctx = { signal: new AbortController().signal } as unknown as Context;
const TASK = 'Get three quotes for the boiler service.';
const SIDE = 'What is the weather like today?';

function models(requests: Request[]) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    const messages = context.messages ?? [];
    const last = messages.findLastIndex((x) => x.role === 'user');
    const input = JSON.stringify(messages[last]?.content ?? '');
    const results = messages.slice(last + 1).filter((x) => x.role === 'toolResult');
    const kind = input.includes('interrupted work item')
      ? 'nudge'
      : input.includes(SIDE)
        ? 'side'
        : input.includes(TASK)
          ? 'task'
          : 'other';
    if (!results.length) requests.push({ kind, at: Date.now(), input });
    const opened = results[0]
      ? /\\"id\\":\\"([0-9a-f-]{36})\\"/.exec(JSON.stringify(results[0].content))?.[1]
      : undefined;
    const itemId = /\\"id\\":\\"([0-9a-f-]{36})\\"/.exec(input)?.[1];
    const plan: ScriptedCall[] =
      kind === 'task'
        ? [
            [
              'work_open',
              {
                title: 'Boiler quotes',
                doneWhen: 'Three written quotes are in',
                nextAction: 'Ask the companies',
                authority: 'act',
              },
            ],
          ]
        : kind === 'nudge'
          ? [
              [
                'run_outcome',
                {
                  outcome: 'done',
                  reason: 'Quotes are in',
                  evidence: 'Three quotes in the inbox',
                  workItemId: opened ?? itemId ?? 'missing',
                },
              ],
            ]
          : [];
    const next = plan[results.length];
    const text =
      kind === 'side'
        ? 'Sunny and 14 degrees.'
        : kind === 'nudge'
          ? 'Back on the quotes.'
          : 'On it.';
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: next
        ? [{ type: 'toolCall', id: randomUUID(), name: next[0], arguments: next[1] }]
        : [{ type: 'text', text }],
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

const requests: Request[] = [];
const dir = await mkdtemp(join(tmpdir(), 'resume-nudge-'));
const runtime = await createRuntime(dir, {
  models: models(requests),
  modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
  keySecret: 'test-secret-that-is-long-enough-1234',
});
after(async () => {
  await runtime.close();
  await rm(dir, { recursive: true, force: true });
});

async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 600 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(check(), what);
}
const say = async (chatId: string, text: string) =>
  (
    await runtime.submit(chatId, text, randomUUID(), null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    })
  ).wait(ctx);
const count = (kind: Request['kind']) => requests.filter((r) => r.kind === kind).length;
const journal = (chatId: string) =>
  (
    runtime.store.db
      .prepare(
        "SELECT payloadJson FROM journal_entries WHERE chatId=? AND kind='message' AND authorKind='bot' ORDER BY seq",
      )
      .all(chatId) as { payloadJson: string }[]
  ).map((row) => String((JSON.parse(row.payloadJson) as { text?: unknown }).text ?? ''));

test(
  'a side question in the middle of a task is answered at once, then the runtime nudges the bot back to the item exactly once, and a finished item is not nudged again',
  { timeout: 60000 },
  async () => {
    const bot = runtime.createBot(
      { name: 'Boiler PA', instructions: 'Personal assistant.' },
      'owner',
    );
    const desk = (await runtime.desks.ensure(bot.id, 'owner'))!;
    await say(desk.id, TASK);
    await until(() => !runtime.store.run(desk.id), 'the task turn settles');
    const [item] = runtime.workItems.forChat(desk.id, 'owner');
    assert.equal(item?.status, 'open');
    assert.equal(count('nudge'), 0, 'the turn that opened the item does not nudge itself');

    await say(desk.id, SIDE);
    await until(() => count('nudge') === 1, 'the bot is nudged back to the item');
    assert.ok(
      journal(desk.id).some((text) => text.includes('Sunny')),
      'the answer was already recorded',
    );
    await until(
      () => runtime.workItems.forChat(desk.id, 'owner').length === 0 && !runtime.store.run(desk.id),
      'the nudged slice finishes the item',
    );
    const nudge = requests.find((r) => r.kind === 'nudge')!;
    assert.match(nudge.input, /Boiler quotes/);
    assert.match(nudge.input, /Ask the companies/);
    assert.match(nudge.input, /Continue it, or record why not/);
    const nudgeRun = runtime.store.latestRun(desk.id)!;
    assert.equal(runtime.workItems.executions.forRun(nudgeRun.id)?.workItemId, item.id);
    const sideRun = runtime.store.db
      .prepare(
        'SELECT id FROM runs WHERE chatId=? AND id<>? ORDER BY created DESC,rowid DESC LIMIT 1',
      )
      .get(desk.id, nudgeRun.id)!;
    assert.equal(
      runtime.workItems.executions.forRun(String(sideRun.id)),
      undefined,
      'the answered question is not rebound to the target',
    );

    await say(desk.id, SIDE);
    await until(
      () => count('side') === 2 && !runtime.store.run(desk.id),
      'the second question is answered',
    );
    assert.equal(count('nudge'), 1, 'nothing is left to return to');
  },
);
