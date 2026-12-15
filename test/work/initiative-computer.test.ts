import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { fake } from '../support/fake.ts';
import type { AssistantMessage, JsonObject } from '@earendil-works/pi-ai';
import type { ComputerProvider } from '../../server/computers/index.ts';
import type { WorkerMessage, WorkerSocket } from '../../server/execution/index.ts';

test(
  'a wake leases its own computer and reads a page, but cannot queue work on a personal computer',
  { timeout: 60000 },
  async (t) => {
    const steps: string[] = [];
    const results: { name: string; error: boolean; text: string }[] = [];
    const models = createModels();
    models.setProvider(openaiProvider());
    models.streamSimple = (model, context) => {
      const last = context.messages.findLastIndex((message) => message.role === 'user');
      const input = JSON.stringify(context.messages[last]?.content ?? '');
      const itemId = /Work item id: ([A-Za-z0-9_-]+)/.exec(input)?.[1] ?? 'missing';
      const tools = context.messages
        .slice(last + 1)
        .filter((message) => message.role === 'toolResult');
      if (tools.length) {
        const result = tools.at(-1)!;
        results.push({
          name: result.toolName,
          error: result.isError,
          text: JSON.stringify(result.content),
        });
      }
      const leaseText =
        tools
          .find((message) => message.toolName === 'cloud_acquire')
          ?.content.filter((part) => part.type === 'text')
          .map((part) => part.text)
          .join('') ?? '';
      const jobId = /"jobId"\s*:\s*"([^"]+)"/.exec(leaseText)?.[1] ?? 'missing';
      const personal: [string, JsonObject] = [
        'computer_run',
        { computer: 'Personal Mac', command: 'date', intent: 'Read the date on the Mac' },
      ];
      const woken: [string, JsonObject][] = [
        ['cloud_acquire', { requestKey: 'wake-owned' }],
        [
          'cloud_action',
          { jobId, action: { type: 'browse', op: 'open', url: 'https://news.example/council' } },
        ],
        ['cloud_action', { jobId, action: { type: 'browse', op: 'read' } }],
        personal,
        ['cloud_release', { jobId }],
        [
          'run_outcome',
          {
            outcome: 'done',
            workItemId: itemId,
            reason: 'Read the public council notice',
            evidence: 'Council meeting is Friday',
          },
        ],
      ];
      const next = (input.includes('Run it yourself') ? [personal] : woken)[tools.length];
      const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
        role: 'assistant',
        api: model.api,
        provider: model.provider,
        model: model.id,
        content: next
          ? [{ type: 'toolCall', id: randomUUID(), name: next[0], arguments: next[1] }]
          : [{ type: 'text', text: 'Council meeting is Friday.' }],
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
    const provider = fake<ComputerProvider>({
      async list() {
        return [];
      },
      async create({ labels }) {
        return { id: 'wake-vm', state: 'running', labels, freshHome: true };
      },
      async inspect() {
        return { id: 'wake-vm', state: 'running' };
      },
      async validate() {
        return { ready: true };
      },
      async setTimeout() {},
      async resume() {
        return { id: 'wake-vm', state: 'running' };
      },
      async pause() {},
      async act(_id, action) {
        steps.push(action.type === 'browse' ? action.op : action.type);
        return {
          ok: true,
          url: 'https://news.example/council',
          title: 'Council',
          text: 'Council meeting is Friday.',
        };
      },
    });
    const dir = await mkdtemp(join(tmpdir(), 'initiative-computer-'));
    const runtime = await createRuntime(dir, {
      models,
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
      keySecret: 'test-secret-that-is-long-enough-1234',
      cloudProvider: provider,
      cloudConfig: { enabled: true, apiKey: 'fixture', budgetMinutes: 100, allowedBots: [] },
    });
    t.after(async () => {
      await runtime.close();
      await rm(dir, { recursive: true, force: true });
    });
    const bot = runtime.createBot({ name: 'Council PA' }, 'owner');
    runtime.cloud.allowedBots.push(bot.id);
    const desk = await runtime.desks.ensure(bot.id, 'owner');
    const capabilities = ['exec:general'];
    const { code } = runtime.execution.createEnrollment({
      capabilities,
      botIds: ['*'],
      access: 'full',
      account: 'owner',
    });
    const { workerId } = runtime.execution.enroll({ code, name: 'Personal Mac' });
    const ran: string[] = [];
    const socket = new EventEmitter() as EventEmitter & WorkerSocket;
    socket.readyState = 1;
    socket.close = () => {};
    socket.send = (json) => {
      const frame = JSON.parse(json);
      if (frame.type !== 'execute') return;
      ran.push(frame.job.id);
      queueMicrotask(() =>
        runtime.execution.receive(
          workerId,
          fake<WorkerMessage>({
            type: 'complete',
            jobId: frame.job.id,
            generation: frame.generation,
            status: 'completed',
            result: { output: 'Monday', exitCode: 0 },
          }),
        ),
      );
    };
    runtime.execution.attach(workerId, socket);
    runtime.execution.receive(
      workerId,
      fake<WorkerMessage>({
        type: 'hello',
        version: 1,
        inventory: { capabilities, platform: 'darwin', resources: { freeMemory: 1 } },
      }),
    );
    const seed = runtime.store.beginRun(desk.id, 'seed', null)!;
    const { item } = runtime.workItems.open(
      desk.id,
      'owner',
      {
        title: 'Check the council notice',
        doneWhen: 'The meeting date is known',
        nextAction: 'Read the public notice',
        nextActionAt: Date.now() - 1_000,
      },
      { chatId: desk.id, account: 'owner', runId: seed.id, stopEpoch: 0 },
    );
    runtime.store.finishRun(seed.id, 'completed');
    await runtime.wake.tick();
    assert.deepEqual(steps, ['open', 'read']);
    assert.equal(
      results.find((result) => result.name === 'cloud_acquire')?.error,
      false,
      JSON.stringify(results),
    );
    assert.equal(results.find((result) => result.name === 'computer_run')?.error, true);
    assert.equal(results.find((result) => result.name === 'cloud_release')?.error, false);
    assert.equal(runtime.store.db.prepare('SELECT COUNT(*) AS n FROM execution_jobs').get()!.n, 0);
    const wake = runtime.store.db
      .prepare('SELECT runId,taskChatId FROM wake_runs WHERE workItemId=?')
      .get(item.id) as { runId: string; taskChatId: string };
    assert.equal(runtime.workItems.outcomeFor(wake.runId)!.outcome, 'done');
    assert.equal(runtime.policy.cards(wake.taskChatId).length, 0);
    assert.deepEqual(ran, []);
    await (
      await runtime.submit(desk.id, 'Run it yourself', randomUUID(), null, {
        source: 'owner',
        words: 'person',
        account: 'owner',
      })
    ).wait(BACKGROUND_CONTEXT);
    assert.equal(ran.length, 1, 'the person may use the same computer through the same bot');
  },
);
