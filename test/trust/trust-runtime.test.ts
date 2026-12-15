import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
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

import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { ScriptedCall } from '../support/run-tools-fixture.ts';
import type { DispatchedJob, WorkerMessage } from '../../server/execution/index.ts';

type Frame = { type: string; job: DispatchedJob };

function models(plans: Map<string, ScriptedCall[]>) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    const last = context.messages.findLastIndex((x) => x.role === 'user');
    const input = JSON.stringify(context.messages[last]?.content);
    const results = context.messages.slice(last + 1).filter((x) => x.role === 'toolResult');
    const next = ([...plans.entries()].find(([key]) => input.includes(key))?.[1] ?? [])[
      results.length
    ];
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
const boot = (dir: string, plans = new Map<string, ScriptedCall[]>()) =>
  createRuntime(dir, {
    models: models(plans),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    keySecret: 'test-secret-that-is-long-enough-1234',
  });

class Socket extends EventEmitter {
  declare readyState: number;
  declare onExecute: (frame: Frame) => void;
  constructor(onExecute: (frame: Frame) => void) {
    super();
    this.readyState = 1;
    this.onExecute = onExecute;
  }
  send(json: string) {
    const frame = JSON.parse(json);
    if (frame.type === 'execute') queueMicrotask(() => this.onExecute(frame));
  }
  close() {
    this.readyState = 3;
    this.emit('close');
  }
}

test('a Deny rule on a bot stops its shell send before the computer sees it, and leaves the "Blocked by your rule" record', async (t) => {
  const SEND = "curl -q --noproxy '*' -sS -X POST https://api.example.com/items";
  const plans = new Map<string, ScriptedCall[]>([
    [
      'post it',
      [['computer_run', { computer: 'Alpha Mac', command: SEND, intent: 'Post the item' }]],
    ],
  ]);
  const dir = await mkdtemp(join(tmpdir(), 'botroom-blocked-'));
  const runtime = await boot(dir, plans);
  t.after(async () => {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const { code } = runtime.execution.createEnrollment({
    capabilities: ['exec:general'],
    botIds: ['*'],
    access: 'full',
    account: 'owner',
  });
  const identity = runtime.execution.enroll({ code, name: 'Alpha Mac' });
  const executed: string[] = [];
  runtime.execution.attach(identity.workerId, new Socket((frame) => executed.push(frame.job.id)));
  runtime.execution.receive(
    identity.workerId,
    fake<WorkerMessage>({
      type: 'hello',
      version: 1,
      inventory: {
        capabilities: ['exec:general'],
        platform: 'darwin',
        resources: { freeMemory: 100 },
      },
    }),
  );
  const bot = runtime.createBot({ name: 'Sender' });
  runtime.policy.save({
    rule: { scope: 'bot', botId: bot.id, action: 'computer_run', decision: 'deny' },
    expectedRevision: runtime.policy.revision,
  });
  const chat = await runtime.createChat(bot.id);
  await (
    await runtime.submit(chat.id, 'post it', randomUUID(), null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    })
  ).wait(ctx);
  const [job] = runtime.execution.jobs(chat.id);
  assert.equal(job!.status, 'cancelled');
  assert.match(job!.reason!, /^Blocked by your rule: send to api\.example\.com\./);
  assert.deepEqual(executed, [], 'the computer never received the command');
  const cards = runtime.policy.cards(chat.id);
  assert.equal(cards.length, 1);
  assert.equal(cards[0]!.status, 'denied');
  assert.deepEqual(cards[0]!.payload.blocked, { crossing: 'send to api.example.com' });
});
