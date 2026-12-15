import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { Mandates } from '../../server/work/mandates.ts';
import type { AssistantMessage } from '@earendil-works/pi-ai';

function models(recordOutcome = true) {
  const m = createModels();
  m.setProvider(openaiProvider());
  m.streamSimple = (model, context) => {
    const text = JSON.stringify(context.messages ?? '');
    const itemId = /Work item id: ([A-Za-z0-9_-]+)/.exec(text)?.[1];
    const called = (context.messages ?? []).some(
      (message) => message.role === 'toolResult' && message.toolName === 'run_outcome',
    );
    const act = itemId && !called && recordOutcome;
    if (process.env.WAKE_DEBUG)
      console.error('WAKE_DEBUG', JSON.stringify({ itemId, called, head: text.slice(0, 700) }));
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: act
        ? [
            {
              type: 'toolCall',
              id: randomUUID(),
              name: 'run_outcome',
              arguments: {
                outcome: 'ask',
                reason: 'The council needs a decision',
                waitingOn: 'Alex',
                workItemId: itemId,
              },
            },
          ]
        : [{ type: 'text', text: 'I checked the thread and need a decision.' }],
      stopReason: act ? 'toolUse' : 'stop',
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

test(
  'a due work item wakes in a hidden task thread and delivers an ask to the desk',
  { timeout: 60000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'wake-'));
    const runtime = await createRuntime(dir, {
      models: models(),
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    });
    t.after(async () => {
      await runtime.close();
      await rm(dir, { recursive: true, force: true });
    });
    const bot = runtime.createBot({ name: 'PA', instructions: 'Personal assistant.' }, 'owner');
    const desk = await runtime.desks.ensure(bot.id, 'owner');
    const seeded = runtime.store.beginRun(desk.id, 'seed', null)!;
    const created = runtime.workItems.open(
      desk.id,
      'owner',
      {
        title: 'Reply to the council',
        doneWhen: 'The council has the missing receipt',
        nextAction: 'Check the portal',
        nextActionAt: Date.now() - 1_000,
        authority: 'read',
      },
      { chatId: desk.id, account: 'owner', runId: seeded.id, stopEpoch: 0, taskId: 'seed-task' },
    ).item;
    runtime.store.finishRun(seeded.id, 'completed');

    await runtime.wake.tick();

    const notes = runtime.wake.notifications(desk.id);
    assert.equal(notes.length, 1);
    assert.match(notes[0]!, /Wake result for "Reply to the council" · Needs you/);
    assert.match(notes[0]!, /Waiting on: Alex/);
    assert.match(notes[0]!, /I checked the thread and need a decision/);
    const wake = runtime.store.db
      .prepare('SELECT status,taskChatId,runId FROM wake_runs WHERE workItemId=?')
      .get(created.id) as { status: string; taskChatId: string; runId: string };
    assert.equal(wake.status, 'delivered');
    assert.equal(runtime.workItems.executions.forRun(wake.runId)?.workItemId, created.id);
    assert.equal(
      runtime.workItems.executions.forRun(seeded.id),
      undefined,
      'opening future work does not make the person’s request item-owned',
    );
    const thread = runtime.store.thread(wake.taskChatId);
    assert.equal(thread!.kind, 'task');
    const item = runtime.store.db
      .prepare('SELECT status,nextActionAt FROM work_items WHERE id=?')
      .get(created.id) as { status: string; nextActionAt: number | null };
    assert.equal(item.status, 'waiting');
    assert.equal(item.nextActionAt, null, 'ask without a wake time clears the old due time');

    const snapshot = await runtime.snapshot(desk.id, 'owner');
    assert.ok(snapshot.chats.some((c) => c.id === desk.id));
    assert.ok(
      !snapshot.chats.some((c) => c.id === wake.taskChatId),
      'the task thread never reaches the UI',
    );
    assert.ok(
      snapshot.wakeResults.some((text) => text.includes('Wake result for "Reply to the council"')),
    );
    assert.deepEqual(
      snapshot.wakeReplies,
      ['I checked the thread and need a decision.'],
      "the conversation shows the bot's own words",
    );
    assert.equal(snapshot.wakeResultTimes.length, 1);
    assert.equal(typeof snapshot.wakeResultTimes[0], 'number');
    const chatSnap = await runtime.chatSnapshot(desk.id, 'owner');
    assert.deepEqual(chatSnap.wakeResultTimes, snapshot.wakeResultTimes);
  },
);

test(
  'A wake outcome-repair admission retains its source execution when the owner pauses',
  { timeout: 60000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'wake-repair-pause-'));
    let itemId = '',
      paused = false,
      calls = 0;
    const scripted = models(false),
      stream = scripted.streamSimple;
    scripted.streamSimple = (...args) => {
      calls++;
      return stream(...args);
    };
    const runtime = await createRuntime(dir, {
      models: scripted,
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
      beforeAdmission: ({ requestId }) => {
        if (!requestId.endsWith('-outcome')) return;
        runtime.workItems.suspend(
          desk.id,
          'owner',
          { id: itemId, expectedRevision: 1, action: 'pause' },
          { scope: 'fixture-private', stopEpoch: 0, assertResume() {} },
          'pause-repair',
        );
        paused = true;
      },
    });
    t.after(async () => {
      await runtime.close();
      await rm(dir, { recursive: true, force: true });
    });
    const bot = runtime.createBot(
      { name: 'Repair fixture', instructions: 'Synthetic only.' },
      'owner',
    );
    const desk = await runtime.desks.ensure(bot.id, 'owner');
    const seeded = runtime.store.beginRun(desk.id, 'seed-repair')!;
    itemId = runtime.workItems.open(
      desk.id,
      'owner',
      { title: 'Check later', doneWhen: 'Checked', nextActionAt: Date.now() - 1000 },
      { chatId: desk.id, account: 'owner', runId: seeded.id, stopEpoch: 0, taskId: 'seed-repair' },
    ).item.id;
    runtime.store.finishRun(seeded.id, 'completed');
    await runtime.wake.tick();
    const deadline = Date.now() + 5000;
    while (!paused && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(paused, true, 'the normal missing-outcome repair attempted admission');
    assert.equal(calls, 1, 'the first wake ran, but its repair did not start a second model call');
    assert.equal(runtime.workItems.forPanel(desk.id, 'owner')[0]?.status, 'pausing');
  },
);

test(
  'Goal Stop before its future due time prevents an ordinary fallback wake',
  { timeout: 60000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'goal-stop-future-'));
    let calls = 0;
    const scripted = models(),
      stream = scripted.streamSimple;
    scripted.streamSimple = (...args) => {
      calls++;
      return stream(...args);
    };
    const runtime = await createRuntime(dir, {
      models: scripted,
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    });
    t.after(async () => {
      await runtime.close();
      await rm(dir, { recursive: true, force: true });
    });
    const bot = runtime.createBot(
      { name: 'Future goal', instructions: 'Synthetic only.' },
      'owner',
    );
    const desk = await runtime.desks.ensure(bot.id, 'owner');
    const seeded = runtime.store.beginRun(desk.id, 'seed-goal')!;
    const dueAt = Date.now() + 1000;
    const item = runtime.workItems.open(
      desk.id,
      'owner',
      { title: 'Check later', doneWhen: 'Checked', nextActionAt: dueAt },
      { chatId: desk.id, account: 'owner', runId: seeded.id, stopEpoch: 0, taskId: 'seed-goal' },
    ).item;
    runtime.store.finishRun(seeded.id, 'completed');
    new Mandates(runtime.store.db).create({
      workItemId: item.id,
      rootRunId: seeded.id,
      chatId: desk.id,
      botId: bot.id,
      account: 'owner',
      cardId: 'synthetic-card',
      spendLimitMicros: 5000,
      endsAt: dueAt + 60000,
    });
    assert.equal(
      runtime.workItems.due(dueAt + 1).some((row) => row.id === item.id),
      true,
    );
    runtime.goalRuns.act('owner', item.id, 'stop');
    runtime.wake.now = () => dueAt + 1;
    await runtime.wake.tick();
    assert.equal(calls, 0);
    assert.equal(
      runtime.workItems.due(dueAt + 1).some((row) => row.id === item.id),
      false,
    );
    assert.equal(
      runtime.store.db.prepare('SELECT id FROM wake_runs WHERE workItemId=?').get(item.id),
      undefined,
    );
  },
);

test(
  'Pause during real wake admission fences the selected generation before any model or tool runs',
  { timeout: 60000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'wake-pause-'));
    let itemId = '',
      paused = false,
      calls = 0;
    const scripted = models(),
      stream = scripted.streamSimple;
    scripted.streamSimple = (...args) => {
      calls++;
      return stream(...args);
    };
    const runtime = await createRuntime(dir, {
      models: scripted,
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
      beforeAdmission: ({ requestId }) => {
        if (!requestId.startsWith('wake-')) return;
        runtime.workItems.suspend(
          desk.id,
          'owner',
          { id: itemId, expectedRevision: 1, action: 'pause' },
          { scope: 'fixture-private', stopEpoch: 0, assertResume() {} },
          'pause-admission',
        );
        paused = true;
      },
    });
    t.after(async () => {
      await runtime.close();
      await rm(dir, { recursive: true, force: true });
    });
    const bot = runtime.createBot(
      { name: 'Pause fixture', instructions: 'Synthetic only.' },
      'owner',
    );
    const desk = await runtime.desks.ensure(bot.id, 'owner');
    const seeded = runtime.store.beginRun(desk.id, 'seed')!;
    const item = runtime.workItems.open(
      desk.id,
      'owner',
      { title: 'Check later', doneWhen: 'Checked', nextActionAt: Date.now() - 1000 },
      { chatId: desk.id, account: 'owner', runId: seeded.id, stopEpoch: 0, taskId: 'seed-pause' },
    ).item;
    itemId = item.id;
    runtime.store.finishRun(seeded.id, 'completed');
    const unrelated = runtime.store.beginRun(desk.id, 'unrelated-person-request')!;
    await runtime.wake.tick();
    assert.equal(paused, true);
    assert.equal(calls, 0, 'the model never starts after the owner pauses during admission');
    assert.equal(runtime.store.latestRun(desk.id)?.id, unrelated.id);
    assert.equal(runtime.store.latestRun(desk.id)?.status, 'running');
    assert.equal(runtime.workItems.forPanel(desk.id, 'owner')[0]?.status, 'pausing');
    assert.equal(runtime.workItems.executions.runs(item.id).length, 0);
    await runtime.wake.tick();
    assert.equal(calls, 0, 'a subsequent tick cannot restore the selected item');
  },
);
