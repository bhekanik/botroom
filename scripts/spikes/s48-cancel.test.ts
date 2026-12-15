import '../../test/spend/paid-spend-holds.test.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createRuntime } from '../../server/runtime/compose.ts';
import {
  fixture,
  modelCase,
  bounded,
  receipt,
  SECRET,
} from '../../test/support/paid-spend-fixture.ts';

for (const adapter of ['custom']) {
  for (const phase of ['before-dispatch', 'accepted', 'output']) {
    test(
      `${adapter}: request cancel ${phase}`,
      { timeout: 15_000 },
      (t) => modelCase(t, adapter, phase) as unknown as Promise<void>,
    );
  }
}

for (const adapter of ['custom']) {
  test(
    `${adapter}: runtime Stop reaches the real Pi HTTP adapter`,
    { timeout: 20_000 },
    async (t) => {
      const f = await fixture(t);
      const dir = await mkdtemp(join(tmpdir(), 'botroom-s48-'));
      const models = createModels();
      models.setProvider(openaiProvider());
      const runtime = await createRuntime(dir, {
        models,
        keySecret: SECRET,
        modelChoices: [
          { provider: 'openai', id: 'gpt-4.1', name: 'Unavailable fixture subscription' },
        ],
      });
      t.after(async () => {
        await runtime.close();
        await rm(dir, { recursive: true, force: true });
      });
      const added = await runtime.customProviders.create('owner', {
        name: 'S48 fixture',
        baseUrl: `${f.url}/v1`,
        key: 's48-synthetic-provider-key',
      });
      const bot = runtime.createBot({ name: 'S48', provider: added.id, model: 's48-model' });
      const chat = await runtime.createChat(bot.id);
      const submission = await runtime.submit(
        chat.id,
        'Synthetic request to stop',
        's48-stop',
        null,
        { source: 'owner', words: 'person', account: 'owner' },
      );
      await bounded(f.accepted.promise);
      await bounded(runtime.stop(chat.id));
      await bounded(submission.wait(ctx).catch(() => null));
      await bounded(f.disconnected.promise);
      assert.equal(f.state.calls, 1);
      assert.equal(runtime.store.latestRun(chat.id)!.status, 'cancelled');
      const busy = (await runtime.snapshot(chat.id)).chats.find((row) => row.id === chat.id)!.busy;
      assert.equal(busy, false);
      receipt({
        adapter,
        phase: 'accepted',
        control: 'runtime.stop',
        dispatches: f.state.calls,
        activeSockets: f.state.activeSockets,
        busy,
        runStatus: runtime.store.latestRun(chat.id)!.status,
        rows: runtime.store.db.prepare('SELECT source, quantity FROM cost_events').all(),
      });
    },
  );
}

await import('../../test/voice/request-cancellation.test.ts');
await import('../../test/voice/speech-cancellation.test.ts');
await import('../../test/conversation/search-cancellation-runtime.test.ts');
