import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import type { AssistantMessage, Message } from '@earendil-works/pi-ai';
import type { TestContext } from 'node:test';
import type { ScriptRunRow } from '../../server/work/scripts/script-run-store.ts';
import type { ScheduleRunRow } from '../../server/work/schedules/schedule-runs.ts';

function scriptedModel() {
  const models = createModels();
  models.setProvider(openaiProvider());
  const inputs: string[] = [];
  models.streamSimple = (model, context) => {
    const last = context.messages.findLastIndex((message) => message.role === 'user');
    const reported = context.messages
      .slice(last + 1)
      .some((message: Message) => message.role === 'toolResult');
    if (!reported) inputs.push(JSON.stringify(context.messages[last]?.content));
    const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: reported
        ? [{ type: 'text', text: 'The check found something.' }]
        : [
            {
              type: 'toolCall',
              id: randomUUID(),
              name: 'run_outcome',
              arguments: { outcome: 'done', reason: 'Reported.', evidence: 'Script result' },
            },
          ],
      stopReason: reported ? 'stop' : 'toolUse',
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
  return { models, inputs };
}

export async function until(check: () => unknown, why = 'The script run did not settle.') {
  for (let n = 0; n < 1000; n++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail(why);
}

export async function scriptWorkspace(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'script-schedule-'));
  const { models, inputs } = scriptedModel();
  const boot = () =>
    createRuntime(dir, {
      models,
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
    });
  let runtime = await boot();
  t.after(async () => {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  const bot = runtime.createBot({ name: 'Watcher', instructions: 'Check things.' }, 'owner');
  const desk = await runtime.desks.ensure(bot.id, 'owner');
  const save = (code: string, name = 'check') =>
    runtime.routineScripts.save(bot.id, 'owner', { name, description: 'A check.', code });
  const schedule = (script: { name: string; input?: Record<string, unknown> }) =>
    runtime.automation.create(
      {
        chatId: desk.id,
        prompt: 'Tell me about changes.',
        spec: { type: 'interval', minutes: 5, script },
      },
      { reviewed: true, account: 'owner' },
    );
  const fire = async (id: string) => {
    runtime.store.db.prepare('UPDATE schedules SET nextDue=? WHERE id=?').run(Date.now() - 1, id);
    await runtime.automation.tick();
  };
  const occurrences = () =>
    runtime.store.db
      .prepare('SELECT * FROM schedule_runs ORDER BY rowid')
      .all() as ScheduleRunRow[];
  const scripts = () =>
    runtime.store.db.prepare('SELECT * FROM script_runs ORDER BY rowid').all() as ScriptRunRow[];
  return {
    get runtime() {
      return runtime;
    },
    bot,
    desk,
    inputs,
    save,
    schedule,
    fire,
    occurrences,
    scripts,
    restart: async () => {
      await runtime.close();
      runtime = await boot();
    },
  };
}
