import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { fixture, bounded, SECRET, QUERY_KEY, receipt } from '../support/paid-spend-fixture.ts';
import { fake } from '../support/fake.ts';
import type { AssistantMessage } from '@earendil-works/pi-ai';

for (const output of [true]) {
  test(
    `runtime Stop cancels real Pi web_search (partial output: ${output})`,
    { timeout: 15_000 },
    async (t) => {
      const f = await fixture(t, { output });
      const models = createModels();
      models.setProvider(openaiProvider());
      let generations = 0;
      models.streamSimple = (model) => {
        generations++;
        const message: AssistantMessage = {
          role: 'assistant',
          api: model.api,
          provider: model.provider,
          model: model.id,
          content: [
            {
              type: 'toolCall',
              id: `search-${generations}`,
              name: 'web_search',
              arguments: { query: 'synthetic S48 fixture' },
            },
          ],
          stopReason: 'toolUse',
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
          stream.push({ type: 'done', reason: 'toolUse', message });
          stream.end(message);
        });
        return stream;
      };
      const dir = await mkdtemp(join(tmpdir(), 'botroom-search-cancel-'));
      const runtime = await createRuntime(dir, {
        models,
        keySecret: SECRET,
        modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted fixture' }],
        webSearch: {
          endpoints: { tavily: f.url },
          fetch: (url, init) => {
            assert.equal(new URL(url as string | URL).origin, f.url);
            return fetch(url, init);
          },
        },
      });
      t.after(async () => {
        await runtime.close();
        await rm(dir, { recursive: true, force: true });
      });
      runtime.webSearch.keys.set('owner', 'tavily', QUERY_KEY);
      const bot = runtime.createBot({ name: 'Search cancellation' }),
        chat = await runtime.createChat(bot.id);
      const submission = await runtime.submit(
        chat.id,
        'Search for synthetic S48 fixture',
        's48-search-stop',
        null,
        { source: 'owner', words: 'person', account: 'owner' },
      );
      await bounded(f.accepted.promise);
      await bounded(runtime.stop(chat.id));
      await bounded(submission.wait(ctx).catch(() => null));
      await bounded(f.disconnected.promise);
      assert.equal(f.state.calls, 1);
      assert.equal(f.state.activeSockets, 0);
      assert.equal(generations, 1, 'Stop starts no retry or fallback generation');
      assert.equal(runtime.store.latestRun(chat.id)!.status, 'cancelled');
      assert.equal(
        (await runtime.snapshot(chat.id)).chats.find((row) => row.id === chat.id)!.busy,
        false,
      );
      assert.equal(runtime.webSearch.reserved.get('owner'), 8000);
      assert.equal(runtime.webSearch.holds.unknown('owner').length, 1);
      assert.equal(
        (
          runtime.store.db
            .prepare("SELECT COUNT(*) AS n FROM cost_events WHERE source='web_search'")
            .get() as { n: number }
        ).n,
        0,
      );
      receipt({
        adapter: 'web_search',
        control: 'runtime.stop',
        output,
        dispatches: f.state.calls,
        activeSockets: f.state.activeSockets,
        runStatus: runtime.store.latestRun(chat.id)!.status,
        held: 8000,
      });
    },
  );
}
