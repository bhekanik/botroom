import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { viaV1 } from '../support/surface-client.ts';
import { fake } from '../support/fake.ts';
import type { AddressInfo } from 'node:net';
import type { AssistantMessage } from '@earendil-works/pi-ai';

import type { Access } from '../../server/access/index.ts';

test(
  'after two cuts the transcript pages return every entry in time order, with no summary and no moved position',
  { timeout: 60000 },
  async (t) => {
    const models = createModels();
    models.setProvider(openaiProvider());
    models.streamSimple = (model, context) => {
      const summary = JSON.stringify(context.messages ?? '').includes('summar');
      const message: AssistantMessage = {
        role: 'assistant',
        api: model.api,
        provider: model.provider,
        model: model.id,
        content: [{ type: 'text', text: summary ? 'SUMMARY' : 'Got it.' }],
        stopReason: 'stop',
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
        stream.push({ type: 'done', reason: 'stop', message });
        stream.end(message);
      });
      return stream;
    };
    const dir = await mkdtemp(join(tmpdir(), 'cp-'));
    const runtime = await createRuntime(dir, {
      models,
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
      compaction: { enabled: true, keepRecentTokens: 1, reserveTokens: 500, backgroundTokens: 0 },
    });
    const access = fake<Access>({
      identity: async () => ({ accountId: 'bk', context: 'ctx', owner: true }),
    });
    const server = createHttpServer(runtime, { access, publicOrigin: 'http://127.0.0.1' });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await runtime.close();
      await rm(dir, { recursive: true, force: true });
    });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const get = async (path: string) => (await viaV1(base, path)).json();
    const bot = runtime.createBot({ name: 'A', instructions: 'x' }, 'owner');
    const chat = await runtime.createChat(bot.id, 'Long', null, 'owner');
    const turn = async (text: string) => {
      const submission = await runtime.submit(chat.id, text, randomUUID(), null, {
        source: 'owner',
        words: 'person',
      });
      await submission.wait(ctx);
    };
    for (let i = 0; i < 4; i++) await turn(`question ${i}`);
    const before = (await get(`/api/state?chat=${chat.id}`)).view;
    assert.ok(await runtime.compactNow(chat.id), 'the first cut');
    for (let i = 4; i < 8; i++) await turn(`question ${i}`);
    assert.ok(await runtime.compactNow(chat.id), 'the second cut');
    await turn('question 8');
    const read = async (query: string) =>
      (await get(`/api/v1/chats/${chat.id}/transcript?${query}`)).data;
    const tail = await read('limit=6');
    const pages = [tail];
    while (pages[0].window.hasEarlier)
      pages.unshift(await read(`before=${pages[0].entries[0].id}&limit=6`));
    const entries = pages.flatMap((page) => page.entries);
    const ids = entries.map((entry) => Number(entry.id));
    assert.ok(
      ids.every((id, i) => i === 0 || id > ids[i - 1]!),
      'entries are in time order, none repeated',
    );
    assert.equal(
      entries.some((entry) => entry.kind === 'pi.compaction'),
      false,
      "a summary is the model's, never a row",
    );
    const whole = (await runtime.transcript(chat.id)).entries ?? [];
    assert.ok(
      whole.some((entry) => entry.kind === 'pi.system' && entry.model?.length),
      'the server keeps what the model was told',
    );
    for (const shown of [entries, before.entries])
      assert.deepEqual(
        shown.flatMap((entry: (typeof entries)[number]) =>
          (entry.model ?? []).filter((message: { role: string }) => message.role === 'system'),
        ),
        [],
        'a client is never sent the system prompt',
      );
    const said = entries
      .filter((entry) => entry.kind === 'botroom.input')
      .map((entry) => entry.model[0].content);
    assert.deepEqual(
      said,
      Array.from({ length: 9 }, (_, i) => `question ${i}`),
      'every message the person sent, back to the first',
    );
    assert.equal(pages[0].window.start, 0);
    assert.equal(tail.window.total, entries.length);
    const cuts = runtime.compactions
      .recent(chat.id)
      .filter((record) => record.audit?.quality === 'degraded');
    assert.equal(cuts.length, 2);
    const found = runtime.doctor
      .overview('owner')
      .cases.filter((item) => item.kind === 'compaction_degraded');
    assert.equal(found.length, 2);
    assert.equal(found[0]!.chat!.id, chat.id);
    assert.equal(
      runtime.doctor.cutAudited({ chatId: chat.id, compactionId: 'later', quality: 'ok' }),
      true,
    );
    assert.deepEqual(
      runtime.doctor
        .overview('owner')
        .cases.filter((item) => item.kind === 'compaction_degraded')
        .map((item) => item.status),
      ['superseded', 'superseded'],
    );
    assert.equal(
      runtime.doctor.cutAudited({ chatId: chat.id, compactionId: 'later', quality: 'ok' }),
      false,
      'nothing is left to close',
    );
    const rows = new Set(entries.map((entry) => entry.journalEntryId));
    for (const row of runtime.store
      .journalList(chat.id, { limit: 500 })
      .filter((row) => row.kind === 'message'))
      assert.ok(rows.has(row.id), `journal entry ${row.id} has its row`);
    const held = (await get(`/api/state?chat=${chat.id}`)).view;
    assert.equal(held.window.total, entries.length);
    assert.equal(held.entries.at(-1).id, entries.at(-1).id);
    const first = before.entries[0].id;
    assert.equal(
      entries.find((entry) => entry.id === first)?.id,
      first,
      'an entry shown before a cut is still shown after it',
    );
  },
);
