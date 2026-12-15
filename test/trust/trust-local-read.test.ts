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
import type { WorkerMessage } from '../../server/execution/index.ts';

class Socket extends EventEmitter {
  declare readyState: number;
  constructor() {
    super();
    this.readyState = 1;
  }
  send(json: string) {
    const frame = JSON.parse(json);
    if (frame.type === 'execute') queueMicrotask(() => this.emit('execute', frame));
  }
  close() {
    this.readyState = 3;
    this.emit('close');
  }
}
function models(plans: Map<string, ScriptedCall[]>) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    assert.match(JSON.stringify(context), /mxr --local-read search inbox/);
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

test('calendar provenance reaches state and mxr --local-read now runs without a card in the marked run', async (t) => {
  const plans = new Map<string, ScriptedCall[]>([
    [
      'calendar then digest',
      [
        ['calendar_read', { from: 'today', to: 'tomorrow' }],
        [
          'computer_run',
          {
            computer: 'Alpha Mac',
            command: 'mxr --local-read now',
            intent: 'Check the inbox digest',
          },
        ],
      ],
    ],
  ]);
  const dir = await mkdtemp(join(tmpdir(), 'botroom-labels-'));
  const runtime = await createRuntime(dir, {
    models: models(plans),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    keySecret: 'test-secret-that-is-long-enough-1234',
  });
  t.after(async () => {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const { code } = runtime.execution.createEnrollment({
    capabilities: ['exec:general', 'tool:mxr', 'tool:gog', 'auth:gog'],
    botIds: ['*'],
    access: 'full',
    account: 'owner',
  });
  const identity = runtime.execution.enroll({ code, name: 'Alpha Mac' });
  const socket = new Socket();
  socket.on('execute', (frame) =>
    runtime.execution.receive(
      identity.workerId,
      fake<WorkerMessage>({
        type: 'complete',
        jobId: frame.job.id,
        generation: frame.generation,
        status: 'completed',
        result: {
          output:
            frame.job.kind === 'connector'
              ? JSON.stringify({
                  events: [
                    { id: 'e1', summary: 'Lunch', start: { dateTime: '2026-11-24T12:00:00Z' } },
                  ],
                })
              : 'ok',
          exitCode: 0,
        },
      }),
    ),
  );
  runtime.execution.attach(identity.workerId, socket);
  runtime.execution.receive(
    identity.workerId,
    fake<WorkerMessage>({
      type: 'hello',
      version: 1,
      inventory: {
        capabilities: ['exec:general', 'tool:mxr', 'tool:gog', 'auth:gog'],
        connectors: {
          mxr: { accounts: ['me@example.com'] },
          gog: { accounts: ['me@example.com'] },
        },
        platform: 'darwin',
        resources: { freeMemory: 100 },
      },
    }),
  );
  const bot = runtime.createBot({ name: 'Reader' });
  const chat = await runtime.createChat(bot.id);
  await (
    await runtime.submit(chat.id, 'calendar then digest', randomUUID(), null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    })
  ).wait(ctx);
  const job = runtime.execution.jobs(chat.id).find((j) => j.input.kind === 'shell')!;
  assert.equal(job.input.command, 'mxr --local-read now');
  assert.equal(job.status, 'completed');
  assert.equal(runtime.policy.cards(chat.id).length, 0);
  const root = runtime.store.latestRun(chat.id)!.rootRunId;
  const labels = runtime.store.readLabels(root)!;
  assert.equal(labels.integrity, 'untrusted');
  assert.equal(labels.confidentiality, 'private');
  assert.ok(
    labels.sources.some((source) => source.kind === 'calendar' && source.name === 'Calendar'),
  );
  assert.ok(
    labels.sources.some((source) => source.kind === 'mail' && source.name === 'Mail'),
    'mxr output is named as mail',
  );
  assert.equal(runtime.store.readUntrusted(root), true);
  const snapshot = await runtime.snapshot(chat.id);
  assert.equal(snapshot.trust.enabled, true);
  assert.deepEqual(snapshot.trust.labels, labels);
  assert.deepEqual(snapshot.trust.capabilities, []);
  assert.deepEqual(
    snapshot.trust.flags,
    { approvalOnlyComputer: true },
    'a full-access computer has approval as its only boundary',
  );
  assert.ok(
    JSON.parse(
      runtime.store.db.prepare('SELECT labels FROM execution_jobs WHERE id=?').get(job.id)!
        .labels as string,
    ).sources.some((source: { kind: string }) => source.kind === 'calendar'),
  );
});
