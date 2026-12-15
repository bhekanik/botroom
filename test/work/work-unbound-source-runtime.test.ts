import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Response } from 'undici';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import { createRuntime } from '../../server/runtime/compose.ts';

test(
  'an unbound person request stays Pausing while active, and Resume invents no autonomous wake',
  { timeout: 20000 },
  async (t) => {
    const directory = await mkdtemp(join(tmpdir(), 'work-unbound-source-'));
    const models = createModels();
    models.setProvider(openaiProvider());
    let ready!: () => void;
    const waiting = new Promise<void>((resolve) => {
      ready = resolve;
    });
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let outsideReads = 0;
    let modelCalls = 0;
    models.streamSimple = (model, context) => {
      modelCalls++;
      const results = context.messages.filter((message) => message.role === 'toolResult');
      const opened = results.some((message) => message.toolName === 'work_open');
      const read = results.some((message) => message.toolName === 'web_read');
      const message: AssistantMessage = {
        role: 'assistant',
        api: model.api,
        provider: model.provider,
        model: model.id,
        content: !opened
          ? [1, 2].map((number) => ({
              type: 'toolCall' as const,
              id: randomUUID(),
              name: 'work_open',
              arguments: {
                title: `Separate future item ${number}`,
                doneWhen: `Item ${number} checked`,
              },
            }))
          : !read
            ? [
                {
                  type: 'toolCall',
                  id: randomUUID(),
                  name: 'web_read',
                  arguments: { url: 'https://example.com' },
                },
              ]
            : [{ type: 'text', text: 'The original request read the page.' }],
        stopReason: read ? 'stop' : 'toolUse',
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
      const finish = () => {
        stream.push({ type: 'start', partial: message });
        stream.push({ type: 'done', reason: read ? 'stop' : 'toolUse', message });
        stream.end(message);
      };
      if (opened && !read) {
        ready();
        void released.then(finish);
      } else queueMicrotask(finish);
      return stream;
    };
    const runtime = await createRuntime(directory, {
      models,
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
      webRead: {
        resolve: async () => [{ address: '93.184.216.34', family: 4 }],
        fetchImpl: async () => {
          outsideReads++;
          return new Response('<html><body>Fixture public page</body></html>', {
            status: 200,
            headers: { 'content-type': 'text/html' },
          });
        },
      },
    });
    t.after(async () => {
      release();
      await runtime.close();
      await rm(directory, { recursive: true, force: true });
    });
    const bot = runtime.createBot(
      { name: 'Unbound original', instructions: 'Synthetic.' },
      'owner',
    );
    const desk = await runtime.desks.ensure(bot.id, 'owner');
    const submission = await runtime.submit(
      desk.id,
      'Open two separate future work items, then read https://example.com.',
      'unbound-person-request',
      null,
      { source: 'owner', account: 'owner', words: 'person' },
    );
    await waiting;
    const source = runtime.store.run(desk.id)!;
    const items = runtime.workItems.forPanel(desk.id, 'owner');
    assert.equal(items.length, 2);
    assert.equal(runtime.workItems.executions.forRun(source.id), undefined);
    for (const item of items) {
      assert.equal(runtime.workControls.canControl('owner', item.id), false);
      assert.equal(runtime.workItems.executions.origin(item.id)!.sourceRunId, source.id);
      const paused = await runtime.workControls.pause('owner', item.id, {
        operationId: `pause-${item.id}`,
        expectedRevision: item.revision,
      });
      assert.equal(paused.item.status, 'pausing');
      assert.match(paused.item.pauseProblem ?? '', /execution is not bound to this item/);
    }
    assert.equal(runtime.store.run(desk.id)?.id, source.id);
    assert.equal(outsideReads, 0);
    release();
    await submission.wait(ctx);
    assert.equal(outsideReads, 1);
    assert.equal(runtime.workItems.executions.forRun(source.id), undefined);
    assert.ok(
      runtime.workItems
        .forPanel(desk.id, 'owner')
        .every((item) => ['pausing', 'paused'].includes(item.status)),
    );
    await t.waitFor(() =>
      assert.equal(runtime.workControls.canControl('owner', items[0]!.id), true),
    );
    await t.waitFor(async () => {
      await runtime.workControls.recover();
      assert.ok(
        runtime.workItems.forPanel(desk.id, 'owner').every((row) => row.status === 'paused'),
      );
    });
    const item = runtime.workItems
      .forPanel(desk.id, 'owner')
      .find((row) => row.id === items[0]!.id)!;
    assert.equal(
      item.status,
      'paused',
      JSON.stringify({
        problem: item.pauseProblem,
        source: runtime.store.db.prepare('SELECT id,status FROM runs WHERE id=?').get(source.id),
      }),
    );
    assert.equal(item.nextActionAt, null);
    const callsBeforeResume = modelCalls;
    const resumed = await runtime.workControls.resume('owner', item.id, {
      operationId: `resume-${item.id}`,
      expectedRevision: item.revision,
    });
    assert.equal(
      resumed.item.nextActionAt,
      null,
      'Resume does not invent a previously absent due step',
    );
    await runtime.wake.tick();
    await runtime.wake.tick();
    assert.equal(modelCalls, callsBeforeResume, 'manual work starts no hidden initiative run');
    assert.equal(outsideReads, 1);
  },
);
