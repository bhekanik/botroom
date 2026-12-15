import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels } from '@earendil-works/pi-ai/models';
import { Harness } from '@earendil-works/pi-durable';
import { createRuntime } from '../../server/runtime/compose.ts';

test('an event published while the snapshot checks busy chats is newer than its cursor', async (t) => {
  const open = Harness.open;
  let duringCheck = () => {};
  Harness.open = async (...args) => {
    const harness = await open(...args);
    const inspect = harness.inspect.bind(harness);
    harness.inspect = async (context) => {
      const inspection = await inspect(context);
      duringCheck();
      return inspection;
    };
    return harness;
  };
  t.after(() => {
    Harness.open = open;
  });
  const dir = await mkdtemp(join(tmpdir(), 'botroom-cursor-'));
  const runtime = await createRuntime(dir, {
    models: createModels(),
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }],
  });
  t.after(async () => {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  });
  let ended = 0;
  duringCheck = () => {
    ended = runtime.events.publish('chat.updated', { chatId: 'ended' }).id;
  };
  const snapshot = await runtime.snapshot(null);
  assert.ok(ended > 0);
  assert.ok(Number(snapshot.activityCursor) < ended);
});
