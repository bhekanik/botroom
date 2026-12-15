import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import { createRuntime } from '../../server/runtime/compose.ts';
import { DescendantWorkHolds } from '../../server/work/descendant-work-holds.ts';
import {
  fixture as helperFixture,
  until as helperUntil,
  ctx as helperContext,
} from '../support/helper-background-fixture.ts';

test(
  'Pause aborts the exact active wake and Resume uses its retained calculation once',
  { timeout: 30000 },
  async (t) => {
    let held = false,
      aborted = false,
      resumed = false,
      calculations = 0;
    const models = createModels();
    models.setProvider(openaiProvider());
    models.streamSimple = (model, context, options) => {
      const messages = context.messages ?? [];
      const itemId = /Work item id: ([A-Za-z0-9_-]+)/.exec(JSON.stringify(messages))?.[1];
      if (!itemId) throw new Error('This fixture expected an explicitly bound work item.');
      const calculated = messages.some(
        (message) => message.role === 'toolResult' && message.toolName === 'calculate',
      );
      const ended = messages.some(
        (message) => message.role === 'toolResult' && message.toolName === 'run_outcome',
      );
      const calculate = !calculated;
      if (calculate) calculations++;
      const message: AssistantMessage = {
        role: 'assistant',
        api: model.api,
        provider: model.provider,
        model: model.id,
        content: calculate
          ? [
              {
                type: 'toolCall',
                id: randomUUID(),
                name: 'calculate',
                arguments: { expression: '21*2' },
              },
            ]
          : !ended
            ? [
                {
                  type: 'toolCall',
                  id: randomUUID(),
                  name: 'run_outcome',
                  arguments: {
                    workItemId: itemId,
                    outcome: 'done',
                    reason: 'Checked the retained calculation',
                    evidence: 'The retained calculation returned 42.',
                  },
                },
              ]
            : [{ type: 'text', text: 'The checked answer is 42.' }],
        stopReason: calculate || !ended ? 'toolUse' : 'stop',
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
        if (calculated && !resumed) {
          held = true;
          const cancel = () => {
            aborted = true;
            const stopped: AssistantMessage = {
              ...message,
              content: [],
              stopReason: 'aborted',
              errorMessage: 'aborted',
            };
            stream.push({ type: 'error', reason: 'aborted', error: stopped });
            stream.end(stopped);
          };
          if (options?.signal?.aborted) cancel();
          else options?.signal?.addEventListener('abort', cancel, { once: true });
        } else {
          stream.push({ type: 'done', reason: message.stopReason as 'stop' | 'toolUse', message });
          stream.end(message);
        }
      });
      return stream;
    };
    const directory = await mkdtemp(join(tmpdir(), 'work-controls-'));
    const runtime = await createRuntime(directory, {
      models,
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    });
    t.after(async () => {
      await runtime.close();
      await rm(directory, { recursive: true, force: true });
    });
    const bot = runtime.createBot(
      { name: 'Pause calculation', instructions: 'Synthetic only.' },
      'owner',
    );
    const desk = await runtime.desks.ensure(bot.id, 'owner');
    const seed = runtime.store.beginRun(desk.id, 'seed-work')!;
    runtime.requesters.recordRun(seed.id, 'owner');
    const item = runtime.workItems.open(
      desk.id,
      'owner',
      { title: 'Checked calculation', doneWhen: '42 is checked', nextActionAt: Date.now() - 1000 },
      { chatId: desk.id, account: 'owner', runId: seed.id, taskId: 'seed-item', stopEpoch: 0 },
    ).item;
    runtime.store.finishRun(seed.id, 'completed');
    const original = runtime.wake.tick();
    const until = async (predicate: () => boolean) => {
      const end = Date.now() + 8000;
      while (!predicate() && Date.now() < end)
        await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(predicate(), true);
    };
    await until(() => held);
    const owned = runtime.workItems.executions.runs(item.id);
    assert.equal(owned.length, 1);
    const unrelated = runtime.store.beginRun(desk.id, 'unrelated-human-request')!;
    const paused = await runtime.workControls.pause('owner', item.id, {
      operationId: 'pause-once',
      expectedRevision: 1,
    });
    await original;
    assert.equal(aborted, true);
    assert.equal(paused.item.status, 'paused');
    assert.equal(runtime.store.run(desk.id)?.id, unrelated.id);
    assert.equal(calculations, 1);
    runtime.store.finishRun(unrelated.id, 'completed');
    resumed = true;
    const ready = await runtime.workControls.resume('owner', item.id, {
      operationId: 'resume-once',
      expectedRevision: paused.item.revision,
    });
    assert.equal(ready.item.status, 'open');
    const origin = runtime.workItems.executions.origin(item.id);
    assert.ok(origin);
    runtime.store.db
      .prepare(
        "INSERT INTO capabilities(id,account,botId,sink,scope,dataClass,createdAt,expiresAt,revokedAt,createdBy,lastUsedAt) VALUES (?,'owner',?,'web',?,'private',?,NULL,NULL,'owner',NULL)",
      )
      .run(
        'changed-after-resume',
        bot.id,
        JSON.stringify({ workItem: origin.rootRunId }),
        Date.now(),
      );
    await assert.rejects(runtime.workControls.runDue(ready.item), /original authority changed/);
    assert.ok(
      runtime.store.db
        .prepare('SELECT 1 FROM work_item_resume_queue WHERE workItemId=?')
        .get(item.id),
    );
    assert.equal(calculations, 1);
    runtime.store.db.prepare('DELETE FROM capabilities WHERE id=?').run('changed-after-resume');
    runtime.wake.now = () => Date.now() + 10;
    await runtime.wake.tick();
    assert.equal(calculations, 1, 'the resumed turn saw and reused the first calculation');
    assert.equal(
      runtime.workItems.row(item.id, { botId: bot.id, account: 'owner' }).status,
      'done',
    );
    const rows = runtime.store.db
      .prepare('SELECT chatId,rootRunId FROM runs WHERE requestId LIKE ?')
      .all(`work-resume-${item.id}-%`);
    assert.equal(rows.length, 1);
    const source = runtime.store.db
      .prepare('SELECT chatId,rootRunId FROM runs WHERE id=?')
      .get(owned[0]!.runId);
    assert.deepEqual(rows[0], source, 'Resume kept the owned task history and root');
  },
);

test(
  'The runtime Resume guard withholds retained input after revocation, expiry, used budget, requester change, private-owner change or Stop',
  { timeout: 30000 },
  async (t) => {
    const directory = await mkdtemp(join(tmpdir(), 'work-controls-authority-'));
    const models = createModels();
    models.setProvider(openaiProvider());
    let modelCalls = 0;
    models.streamSimple = () => {
      modelCalls++;
      throw new Error('This guard test must not start a model.');
    };
    const runtime = await createRuntime(directory, {
      models,
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    });
    t.after(async () => {
      await runtime.close();
      await rm(directory, { recursive: true, force: true });
    });
    for (const condition of [
      'revocation',
      'expiry',
      'budget',
      'requester',
      'owner',
      'stop',
    ] as const) {
      const bot = runtime.createBot(
        { name: `Guard ${condition}`, instructions: 'Synthetic only.' },
        'owner',
      );
      const desk = await runtime.desks.ensure(bot.id, 'owner');
      const seed = runtime.store.beginRun(desk.id, `seed-${condition}`)!;
      runtime.requesters.recordRun(seed.id, 'owner');
      const item = runtime.workItems.open(
        desk.id,
        'owner',
        { title: `Guard ${condition}`, doneWhen: 'Retained input checked' },
        {
          chatId: desk.id,
          account: 'owner',
          runId: seed.id,
          taskId: `item-${condition}`,
          stopEpoch: 0,
        },
      ).item;
      runtime.workItems.executions.bind(seed.id, runtime.workItems.executions.capture(item.id));
      runtime.store.finishRun(seed.id, 'completed');
      const reference = `action-result-intent-${condition}`;
      runtime.workItems.executions.link(reference, seed.id);
      runtime.store.db
        .prepare(
          "INSERT INTO action_continuations(id,kind,referenceId,chatId,rootRunId,deadline,status,content) VALUES (?,'intent',?,?,?,?, 'pending',NULL)",
        )
        .run(`intent:${condition}`, condition, desk.id, seed.rootRunId, Date.now() + 60000);
      runtime.store.db
        .prepare(
          "INSERT INTO capabilities(id,account,botId,sink,scope,dataClass,createdAt,expiresAt,revokedAt,createdBy,lastUsedAt) VALUES (?,?,?,'web',?,'private',?,?,NULL,'owner',NULL)",
        )
        .run(
          `guard-${condition}`,
          'owner',
          bot.id,
          JSON.stringify({ workItem: seed.rootRunId }),
          Date.now(),
          Date.now() + 60000,
        );
      const paused = await runtime.workControls.pause('owner', item.id, {
        operationId: `pause-${condition}`,
        expectedRevision: item.revision,
      });
      assert.equal(paused.item.status, 'paused', condition);
      if (condition === 'revocation')
        runtime.store.db
          .prepare('UPDATE capabilities SET revokedAt=? WHERE id=?')
          .run(Date.now(), `guard-${condition}`);
      if (condition === 'expiry')
        runtime.store.db
          .prepare('UPDATE capabilities SET expiresAt=? WHERE id=?')
          .run(Date.now(), `guard-${condition}`);
      if (condition === 'budget') {
        runtime.budgets.setOverall('owner', 0.01);
        runtime.costs.record({
          id: 'spent-before-resume',
          account: 'owner',
          source: 'openrouter',
          kind: 'conversation',
          resource: 'synthetic',
          amountMicros: 10000,
          pricing: 'metered',
        });
        assert.equal(runtime.budgets.overallReached('owner'), true);
      }
      if (condition === 'requester')
        runtime.store.db
          .prepare('UPDATE run_requesters SET account=? WHERE rootRunId=?')
          .run('account:other', seed.rootRunId);
      if (condition === 'owner')
        runtime.store.db
          .prepare('UPDATE chat_owners SET account=? WHERE chatId=?')
          .run('account:other', desk.id);
      if (condition === 'stop') runtime.workItems.stop(item.id, 'owner');
      const refusal = {
        revocation: /permission was revoked or expired/,
        expiry: /permission was revoked or expired/,
        budget: /spending limit was reached/,
        requester: /original request no longer authorizes/,
        owner: /Only this work item’s owner/,
        stop: /stopped/,
      }[condition];
      await assert.rejects(
        runtime.workControls.resume('owner', item.id, {
          operationId: `resume-${condition}`,
          expectedRevision: paused.item.revision,
        }),
        refusal,
      );
      assert.equal(
        runtime.store.db
          .prepare('SELECT status FROM action_continuations WHERE id=?')
          .get(`intent:${condition}`)!.status,
        'held',
        condition,
      );
      assert.equal(
        runtime.store.db
          .prepare('SELECT 1 FROM work_item_result_releases WHERE reference=?')
          .get(reference),
        undefined,
        condition,
      );
      assert.equal(
        runtime.store.db
          .prepare('SELECT 1 FROM work_item_resume_queue WHERE workItemId=?')
          .get(item.id),
        undefined,
        condition,
      );
      if (condition === 'budget') {
        assert.equal(runtime.budgets.overallSpend('owner').spentMicros, 10000);
        runtime.budgets.setOverall('owner', null);
      }
    }
    assert.equal(modelCalls, 0);
  },
);
test(
  'An actual item-owned helper inherits the exact execution fence and Pause leaves an unrelated human run alone',
  { timeout: 30000 },
  async (t) => {
    const f = await helperFixture(t);
    f.script.parent = (call) =>
      call.step === 0
        ? {
            tool: [
              'helper_run',
              {
                task: 'Read the synthetic reference',
                model: { provider: 'openai', id: 'gpt-4.1' },
                mode: 'background',
              },
            ],
          }
        : { text: 'The helper is working.' };
    f.script.helper = () => ({ hang: true });
    const seed = f.runtime.store.beginRun(f.desk.id, 'owned-helper-seed')!;
    f.runtime.requesters.recordRun(seed.id, 'owner');
    const item = f.runtime.workItems.open(
      f.desk.id,
      'owner',
      {
        title: 'Read the synthetic reference',
        doneWhen: 'The helper reports',
      },
      { chatId: f.desk.id, account: 'owner', runId: seed.id, taskId: 'helper-item', stopEpoch: 0 },
    ).item;
    f.runtime.store.finishRun(seed.id, 'completed');
    const submitted = await f.runtime.submit(
      f.desk.id,
      'Read the synthetic reference',
      'owned-helper',
      null,
      {
        source: 'owner',
        words: 'person',
        account: 'owner',
        workExecution: f.runtime.workItems.executions.capture(item.id),
      },
    );
    await submitted.wait(helperContext);
    assert.equal(await helperUntil(() => f.log.some((call) => call.helper)), true);
    const helper = f.runtime.store.db
      .prepare('SELECT * FROM helper_runs ORDER BY rowid DESC LIMIT 1')
      .get()!;
    const child = f.runtime.store.latestRun(String(helper.childChatId))!;
    assert.equal(f.runtime.workItems.executions.forRun(child.id)?.workItemId, item.id);
    const unrelated = f.runtime.store.beginRun(f.desk.id, 'unrelated-person')!;
    await f.runtime.workControls.pause('owner', item.id, {
      operationId: 'pause-helper',
      expectedRevision: item.revision,
    });
    assert.notEqual(
      f.runtime.store.db.prepare('SELECT status FROM runs WHERE id=?').get(child.id)?.status,
      'running',
    );
    assert.equal(
      f.runtime.store.db.prepare('SELECT status FROM runs WHERE id=?').get(unrelated.id)?.status,
      'running',
    );
    const holds = new DescendantWorkHolds(f.runtime.store.db, f.runtime.workItems.executions);
    f.runtime.store.db.exec('BEGIN IMMEDIATE');
    holds.hold(item.id);
    f.runtime.store.db.exec('COMMIT');
    assert.equal(holds.rows(item.id).length, 1);
    assert.equal(holds.pending(item.id), false);
    assert.equal(
      f.runtime.store.db.prepare('SELECT mode FROM helper_runs WHERE id=?').get(String(helper.id))
        ?.mode,
      'work_held',
    );
  },
);

test(
  'Pause reconciles an actually accepted result after aborting only its exact owned run, without replaying delivery',
  { timeout: 30000 },
  async (t) => {
    for (const kind of ['action', 'native'] as const) {
      const directory = await mkdtemp(join(tmpdir(), 'work-admitted-result-'));
      const models = createModels();
      models.setProvider(openaiProvider());
      let entered!: () => void;
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      let modelCalls = 0;
      let aborted = false;
      models.streamSimple = (model, _context, options) => {
        modelCalls++;
        const message: AssistantMessage = {
          role: 'assistant',
          api: model.api,
          provider: model.provider,
          model: model.id,
          content: [],
          stopReason: 'aborted',
          timestamp: Date.now(),
          usage: {
            input: 1,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 1,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
        };
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
          stream.push({ type: 'start', partial: message });
          const cancel = () => {
            aborted = true;
            stream.push({ type: 'error', reason: 'aborted', error: message });
            stream.end(message);
          };
          if (options?.signal?.aborted) cancel();
          else options?.signal?.addEventListener('abort', cancel, { once: true });
          entered();
        });
        return stream;
      };
      const boot = () =>
        createRuntime(directory, {
          models,
          modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
        });
      let runtime = await boot();
      t.after(async () => {
        await runtime.close();
        await rm(directory, { recursive: true, force: true });
      });
      const bot = runtime.createBot(
        { name: 'Accepted result', instructions: 'Synthetic.' },
        'owner',
      );
      const desk = await runtime.desks.ensure(bot.id, 'owner');
      const root = runtime.store.beginRun(desk.id, 'seed-accepted')!;
      runtime.requesters.recordRun(root.id, 'owner');
      const item = runtime.workItems.open(
        desk.id,
        'owner',
        { title: 'Use the accepted answer', doneWhen: 'Answer checked' },
        {
          chatId: desk.id,
          account: 'owner',
          runId: root.id,
          taskId: 'accepted-item',
          stopEpoch: 0,
        },
      ).item;
      runtime.workItems.executions.bind(root.id, runtime.workItems.executions.capture(item.id));
      runtime.store.finishRun(root.id, 'completed');
      let reference = 'action-result-decision-actually-accepted';
      const content = 'Accepted answer: keep this exact input in the retained transcript.';
      let status: () => unknown;
      if (kind === 'native') {
        const job = runtime.workItems.executions.within(
          runtime.workItems.executions.capture(item.id),
          () =>
            runtime.execution.submit(
              { kind: 'file', action: 'read', path: 'fixture.txt', workspaceId: 'home' },
              { botId: bot.id, chatId: desk.id, requestId: 'native-result-source' },
            ),
        );
        runtime.execution.cancel(job.id);
        reference = `native-result-${job.id}`;
        runtime.store.db
          .prepare(
            "INSERT INTO native_continuations(jobId,chatId,rootRunId,status,content,deadline) VALUES (?,?,?,'submitting',?,?)",
          )
          .run(job.id, desk.id, root.rootRunId, content, root.deadline);
        status = () =>
          runtime.store.db
            .prepare('SELECT status FROM native_continuations WHERE jobId=?')
            .get(job.id)!.status;
      } else {
        status = () =>
          runtime.store.db
            .prepare(
              "SELECT status FROM action_continuations WHERE id='decision:actually-accepted'",
            )
            .get()!.status;
      }
      runtime.workItems.executions.link(reference, root.id);
      if (kind === 'action')
        runtime.store.db
          .prepare(
            "INSERT INTO action_continuations(id,kind,referenceId,chatId,rootRunId,deadline,status,content) VALUES ('decision:actually-accepted','decision','actually-accepted',?,?,?,'submitting',?)",
          )
          .run(desk.id, root.rootRunId, Date.now() + 60000, content);
      await runtime.submit(
        desk.id,
        content,
        reference,
        kind === 'native'
          ? { rootRunId: root.rootRunId, deadline: root.deadline }
          : { rootRunId: root.rootRunId },
        { source: 'internal', account: 'owner' },
      );
      await started;
      const admitted = runtime.store.db
        .prepare('SELECT id FROM runs WHERE requestId=?')
        .get(reference)!;
      const result = await runtime.workControls.pause('owner', item.id, {
        operationId: 'pause-admitted',
        expectedRevision: item.revision,
      });
      assert.equal(aborted, true);
      assert.equal(result.item.status, 'paused');
      assert.equal(status(), 'delivered', kind);
      assert.equal(
        runtime.store.db
          .prepare('SELECT acceptedRunId FROM continuation_work_holds WHERE reference=?')
          .get(reference)!.acceptedRunId,
        admitted.id,
      );
      assert.equal(runtime.workItems.executions.held(String(admitted.id)), true);
      const entries = (await runtime.monitor(desk.id)).entries;
      assert.ok(
        entries.some(
          (entry) => entry.kind === 'botroom.input' && entry.data?.runId === admitted.id,
        ),
      );
      await runtime.close();
      runtime = await boot();
      assert.equal(
        runtime.store.db.prepare('SELECT status FROM work_items WHERE id=?').get(item.id)!.status,
        'paused',
      );
      assert.equal(modelCalls, 1);
      runtime.wake.close();
      await runtime.workControls.resume('owner', item.id, {
        operationId: 'resume-admitted',
        expectedRevision: result.item.revision,
      });
      assert.equal(
        runtime.store.db.prepare('SELECT COUNT(*) AS n FROM runs WHERE requestId=?').get(reference)!
          .n,
        1,
      );
      assert.equal(
        runtime.store.db
          .prepare('SELECT 1 FROM work_item_result_releases WHERE reference=?')
          .get(reference),
        undefined,
      );
      assert.equal(modelCalls, 1);
    }
  },
);
