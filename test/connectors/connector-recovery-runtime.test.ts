import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { fake } from '../support/fake.ts';

import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { WorkerMessage, WorkerSocket } from '../../server/execution/index.ts';

test(
  'a real connector check resumes the same private request after coordinator restart and delivers its result once',
  { timeout: 20000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'connector-recovery-'));
    const drive = await readFile(
      new URL('../fixtures/gog/drive-search.json', import.meta.url),
      'utf8',
    );
    const expired = await readFile(
      new URL('../fixtures/gog/drive-search-invalid-grant.stderr.txt', import.meta.url),
      'utf8',
    );
    const models = createModels();
    models.setProvider(openaiProvider());
    models.streamSimple = (model, context) => {
      const last = context.messages.findLastIndex((message) => message.role === 'user');
      const result = context.messages
        .slice(last + 1)
        .find((message) => message.role === 'toolResult' && message.toolName === 'drive_search');
      const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
        role: 'assistant',
        api: model.api,
        provider: model.provider,
        model: model.id,
        content: result
          ? [
              {
                type: 'text',
                text: JSON.stringify(result).includes('sign_in_expired')
                  ? 'Please sign in to Google.'
                  : 'The budget file is ready.',
              },
            ]
          : [
              {
                type: 'toolCall',
                id: randomUUID(),
                name: 'drive_search',
                arguments: { query: 'budget', limit: 1 },
              },
            ],
        stopReason: result ? 'stop' : 'toolUse',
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
      stream.push({ type: 'start', partial: message });
      stream.push({ type: 'done', reason: message.stopReason, message });
      stream.end(message);
      return stream;
    };
    const boot = () =>
      createRuntime(dir, {
        models,
        modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
      });
    let runtime = await boot(),
      good = false,
      dispatches = 0;
    t.after(async () => {
      await runtime.close();
      await rm(dir, { recursive: true, force: true });
    });
    const bot = runtime.createBot(
      { name: 'Reader', instructions: 'Read the budget file.' },
      'owner',
    );
    const chat = await runtime.desks.ensure(bot.id, 'owner');
    const { code } = runtime.execution.createEnrollment({
      capabilities: ['tool:gog'],
      botIds: [bot.id],
      account: 'owner',
      access: 'off',
    });
    const worker = runtime.execution.enroll({ code, name: 'Synthetic Mac' });
    const attach = () => {
      const socket = new EventEmitter() as EventEmitter & WorkerSocket;
      socket.readyState = 1;
      socket.close = () => {
        socket.readyState = 3;
        socket.emit('close');
      };
      socket.send = (message: string) => {
        const m = JSON.parse(message);
        if (m.type !== 'execute') return;
        dispatches++;
        queueMicrotask(() =>
          runtime.execution.receive(
            worker.workerId,
            fake<WorkerMessage>({
              type: 'complete',
              jobId: m.job.id,
              generation: m.generation,
              status: good ? 'completed' : 'failed',
              result: { output: good ? drive : expired, exitCode: good ? 0 : 1 },
            }),
          ),
        );
      };
      runtime.execution.attach(worker.workerId, socket);
      runtime.execution.receive(
        worker.workerId,
        fake<WorkerMessage>({
          type: 'hello',
          version: 1,
          inventory: {
            capabilities: ['tool:gog'],
            connectors: { gog: { accounts: ['owner@example.com'] } },
            platform: 'test',
            resources: { freeMemory: 1, cpuLoad: 0 },
          },
        }),
      );
    };
    attach();
    runtime.policy.grantCapability({
      account: 'owner',
      botId: bot.id,
      sink: 'net.read',
      dataClass: 'private',
      scope: { hosts: ['www.googleapis.com'], methods: ['GET'], tools: ['drive_search'] },
      expiresAt: Date.now() + 60000,
      createdBy: 'owner',
    });
    const until = async (predicate: () => unknown) => {
      const end = Date.now() + 8000;
      while (!predicate()) {
        assert.ok(Date.now() < end, 'recovery did not finish');
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    };
    await runtime.submit(chat.id, 'Find my budget file.', 'find-budget', null, {
      source: 'owner',
      words: 'person',
      account: 'owner',
    });
    await until(() => runtime.store.latestRun(chat.id)?.status === 'completed');
    const root = runtime.store.latestRun(chat.id)!;
    assert.equal(runtime.connectorChecks.problems('owner')[0]?.code, 'sign_in_expired');
    assert.equal(dispatches, 1);
    await runtime.close();
    runtime = await boot();
    attach();
    good = true;
    await runtime.connectorChecks.recheck('owner', {
      workerId: worker.workerId,
      email: 'owner@example.com',
      service: 'drive',
    });
    await until(() =>
      runtime.store.db
        .prepare("SELECT 1 FROM action_continuations WHERE kind='blocked' AND status='delivered'")
        .get(),
    );
    await until(() => runtime.store.latestRun(chat.id)?.status === 'completed');
    const recovered = runtime.store.latestRun(chat.id)!;
    assert.notEqual(recovered.id, root.id);
    assert.equal(recovered.rootRunId, root.id);
    assert.equal(dispatches, 3, 'one failed read, one Check again read, one resumed work read');
    const entries = (await runtime.transcript(chat.id)).entries;
    assert.equal(
      entries
        .flatMap((entry) => entry.model ?? [])
        .filter(
          (message) =>
            message.role === 'assistant' &&
            JSON.stringify(message.content).includes('The budget file is ready.'),
        ).length,
      1,
    );
    for (const mode of ['stop', 'expiry']) {
      good = false;
      const another = await runtime.createChat(bot.id);
      await runtime.submit(another.id, 'Find my budget file.', `find-budget-${mode}`, null, {
        source: 'owner',
        words: 'person',
        account: 'owner',
      });
      await until(() => runtime.store.latestRun(another.id)?.status === 'completed');
      const blocked = runtime.store.latestRun(another.id)!;
      if (mode === 'stop') await runtime.stop(another.id);
      if (mode === 'expiry')
        runtime.store.db
          .prepare(
            "UPDATE action_continuations SET deadline=? WHERE rootRunId=? AND kind='blocked'",
          )
          .run(Date.now() - 1, blocked.rootRunId);
      good = true;
      await runtime.connectorChecks.recheck('owner', {
        workerId: worker.workerId,
        email: 'owner@example.com',
        service: 'drive',
      });
      await until(
        () =>
          !runtime.store.db
            .prepare(
              "SELECT 1 FROM action_continuations WHERE rootRunId=? AND kind='blocked' AND status IN ('pending','submitting')",
            )
            .get(blocked.rootRunId),
      );
      assert.equal(
        runtime.store.db
          .prepare('SELECT COUNT(*) AS n FROM runs WHERE rootRunId=?')
          .get(blocked.rootRunId)!.n,
        1,
        `${mode} starts no recovery turn`,
      );
    }
  },
);
