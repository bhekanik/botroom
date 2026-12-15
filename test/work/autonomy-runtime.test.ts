import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import type { fetch as undiciFetch } from 'undici';
import type { AssistantMessage } from '@earendil-works/pi-ai';

const PAGES = 30;
const url = (n: number) => `https://pages.example.com/p/${n}`;

test(
  'AU-47: a task that needs 30 page reads reads all 30, and none is refused for a count',
  { timeout: 60_000 },
  async (t) => {
    const models = createModels();
    models.setProvider(openaiProvider());
    const results: { error: boolean; text: string }[] = [];
    models.streamSimple = (model, context) => {
      const done = context.messages.filter((m) => m.role === 'toolResult');
      const checking = context.tools?.some((tool) => tool.name === 'check_sources');
      if (!checking)
        results.splice(
          0,
          results.length,
          ...done.map((m) => ({ error: m.isError === true, text: JSON.stringify(m.content) })),
        );
      const next = done.length < PAGES;
      const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
        role: 'assistant',
        api: model.api,
        provider: model.provider,
        model: model.id,
        content: next
          ? [
              {
                type: 'toolCall',
                id: randomUUID(),
                name: checking ? 'check_sources' : 'web_read',
                arguments: checking ? { unsupported: [1] } : { url: url(done.length + 1) },
              },
            ]
          : [{ type: 'text', text: 'Pages 7, 21 and 30 mention a price over 500.' }],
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
    const dir = await mkdtemp(join(tmpdir(), 'botroom-page-reads-'));
    const runtime = await createRuntime(dir, {
      models,
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
      keySecret: 'test-secret-that-is-long-enough-1234',
      webRead: {
        resolve: async () => [{ address: '93.184.215.14', family: 4 }],
        fetchImpl: (async (input: Parameters<typeof undiciFetch>[0]) =>
          new Response(
            `<html><head><title>Page</title></head><body><p>Page ${String(input).split('/').pop()}. Price: ${Number(String(input).split('/').pop()) % 9 === 0 ? 650 : 120}.</p></body></html>`,
            { status: 200, headers: { 'content-type': 'text/html' } },
          )) as unknown as typeof undiciFetch,
      },
    });
    t.after(async () => {
      await runtime.close();
      await rm(dir, { recursive: true, force: true });
    });
    const bot = runtime.createBot({ name: 'Reader' });
    const chat = await runtime.createChat(bot.id);
    const pages = Array.from({ length: PAGES }, (_, i) => url(i + 1)).join('\n');
    await (
      await runtime.submit(
        chat.id,
        `Read these ${PAGES} pages and tell me which three mention a price over 500.\n\n${pages}`,
        randomUUID(),
        null,
        { source: 'owner', words: 'person', account: 'owner' },
      )
    ).wait(ctx);

    const entries = (await runtime.snapshot(chat.id)).view!.entries;
    const answer = entries
      .flatMap((entry) => entry.model ?? [])
      .findLast((message) => message.role === 'assistant');
    assert.match(JSON.stringify(answer?.content), /Unverified.*Pages 7, 21 and 30/);
    assert.equal(results.length, PAGES, 'a read for every page');
    assert.deepEqual(
      results.filter((r) => r.error || /limit|too many|refus/i.test(r.text)),
      [],
      'no read is refused for a count',
    );
    assert.equal(
      results.filter((r) => /"status\\":\\"ok\\"/.test(r.text)).length,
      PAGES,
      'every page was read',
    );
    assert.equal(
      runtime.policy.cards(chat.id).length,
      0,
      'no card asked for any of the 30 given pages',
    );
  },
);
