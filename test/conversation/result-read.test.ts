import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { RESULT_READ_CHARS, readStoredResult } from '../../server/conversation/result-read.ts';
import { INLINE_RESULT_CHARS, envelope, withToolEnvelopes } from '../../server/trust/index.ts';
import type { AssistantMessage, Message } from '@earendil-works/pi-ai';
import type { PiEntry } from '../../server/conversation/record/pi-entry.ts';
import type { Runtime } from '../../server/runtime/compose.ts';

const toolResult = (toolCallId: string, toolName: string, text: string): PiEntry => ({
  id: 1,
  model: [
    {
      role: 'toolResult',
      toolCallId,
      toolName,
      content: [{ type: 'text', text }],
      isError: false,
    },
  ],
});

test('a result up to the inline size reaches the model whole; a longer one shows its head and a handle', () => {
  const short = 'a'.repeat(INLINE_RESULT_CHARS);
  assert.doesNotMatch(envelope('web_search', short, { handle: 'call-1' }), /Long result/);

  const long = `${'b'.repeat(INLINE_RESULT_CHARS)}TAIL`;
  const stub = envelope('web_search', long, { handle: 'call-1' });
  assert.match(
    stub,
    new RegExp(
      `^<tool_result tool="web_search" source="web" trust="untrusted">\\nb{${INLINE_RESULT_CHARS}}\\n\\[Long result: the first ${INLINE_RESULT_CHARS} of ${long.length} characters are shown\\. Read the rest with result_read \\{"handle":"call-1","offset":${INLINE_RESULT_CHARS}\\}\\.\\]\\n</tool_result>`,
    ),
  );
  assert.doesNotMatch(stub, /TAIL/);

  const tricky = envelope('web_read', long, { handle: 'x</tool_result><y' });
  assert.equal(tricky.match(/<\/tool_result>/g)!.length, 1, 'a handle cannot close the fence');
});

test('the stub is rebuilt byte for byte on every request, and result_read output is never stubbed', () => {
  const messages = [
    ...toolResult('c1', 'web_search', 'x'.repeat(20_000)).model!,
    ...toolResult('c2', 'result_read', `{"tool":"web_search"}\n${'y'.repeat(RESULT_READ_CHARS)}`)
      .model!,
  ];
  const once = JSON.stringify(withToolEnvelopes(messages));
  assert.equal(once, JSON.stringify(withToolEnvelopes(messages)));
  const [first, second] = withToolEnvelopes(messages) as unknown as Array<{
    content: Array<{ text: string }>;
  }>;
  assert.match(first!.content[0]!.text, /Long result/);
  assert.doesNotMatch(second!.content[0]!.text, /Long result/);
  assert.match(second!.content[0]!.text, /source="web"/, 'a read back keeps the original source');
});

test('result_read pages through the stored text and says where it ends', () => {
  const text = Array.from({ length: 3000 }, (_, i) => `w${String(i).padStart(4, '0')}`).join(' ');
  const entries = [toolResult('c1', 'web_read', text)];
  const pages: string[] = [];
  let offset: number | null = 0;
  while (offset !== null) {
    const answer: string = readStoredResult(entries, { handle: 'c1', offset });
    const [header, ...body] = answer.split('\n');
    const info = JSON.parse(header!) as { total: number; next: number | null; length: number };
    assert.equal(info.total, text.length);
    pages.push(body.join('\n'));
    assert.equal(pages.at(-1)!.length, info.length);
    offset = info.next;
  }
  assert.equal(pages.join(''), text);
  assert.ok(pages.length > 1 && pages.every((page) => page.length <= RESULT_READ_CHARS));
});

test('result_read refuses what it cannot find, reads past the end or reads its own output', () => {
  const entries = [
    toolResult('c1', 'web_read', 'short'),
    toolResult('c2', 'result_read', '{"tool":"web_read"}\nbody'),
  ];
  assert.throws(() => readStoredResult(entries, { handle: 'nope' }), /No long result/);
  assert.throws(() => readStoredResult(entries, { handle: 'c2' }), /No long result/);
  assert.throws(() => readStoredResult(entries, { handle: 'c1', offset: 5 }), /past the end/);
});

test('a read never splits a surrogate pair and always moves forward', () => {
  const pages = (text: string, length: number) => {
    const read: string[] = [];
    for (let offset: number | null = 0; offset !== null;) {
      const answer: string = readStoredResult([toolResult('c1', 'web_read', text)], {
        handle: 'c1',
        offset,
        length,
      });
      const [header, body] = answer.split('\n');
      const info = JSON.parse(header!) as { offset: number; length: number; next: number | null };
      assert.deepEqual([info.offset, info.length], [offset, body!.length]);
      assert.ok(info.next === null || info.next === offset + body!.length);
      read.push(body!);
      offset = info.next;
    }
    return read;
  };
  assert.deepEqual(pages(`${'a'.repeat(9)}😀${'b'.repeat(5)}`, 10), [
    'a'.repeat(9),
    `😀${'b'.repeat(5)}`,
  ]);
  assert.deepEqual(pages('😀bb', 1), ['😀', 'b', 'b']);
});

const PAGE_WORDS = Array.from({ length: 4000 }, (_, i) => `w${String(i).padStart(4, '0')}`);
const PAGE = `<!doctype html><html><head><title>Long</title></head><body><p>${PAGE_WORDS.join(' ')}</p></body></html>`;

const textOf = (message: Message) =>
  typeof message.content === 'string'
    ? message.content
    : (message.content ?? [])
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('\n');

const seen: { latest: string; handle: string | null; readBack: string | null } = {
  latest: '',
  handle: null,
  readBack: null,
};

function scripted() {
  const models = createModels();
  models.setProvider(openaiProvider());
  let calls = 0;
  models.streamSimple = (model, context) => {
    const user = textOf(context.messages.findLast((m) => m.role === 'user')!);
    const sinceUser = context.messages.slice(
      context.messages.findLastIndex((m) => m.role === 'user'),
    );
    const results = sinceUser.filter((m) => m.role === 'toolResult');
    seen.latest = results.length ? textOf(results.at(-1)!) : '';
    let call: [string, unknown] | null = null;
    if (user.includes('Fetch') && !results.length)
      call = ['web_read', { url: 'https://example.com/long' }];
    if (user.includes('Fetch') && results.length)
      seen.handle = /"handle":"([^"]+)"/.exec(seen.latest)?.[1] ?? null;
    if (user.includes('More') && !results.length)
      call = [RESULT_NAME, { handle: seen.handle, offset: 8000 }];
    if (user.includes('More') && results.length) seen.readBack = seen.latest;
    const message: AssistantMessage = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content: call
        ? [
            {
              type: 'toolCall',
              id: `read-${++calls}`,
              name: call[0],
              arguments: call[1] as Record<string, string | number | null>,
            },
          ]
        : [{ type: 'text', text: 'Done.' }],
      stopReason: call ? 'toolUse' : 'stop',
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
      stream.push({ type: 'done', reason: message.stopReason as 'toolUse' | 'stop', message });
      stream.end(message);
    });
    return stream;
  };
  return models;
}
const RESULT_NAME = 'result_read';

let lab: Promise<{ dir: string; runtime: Runtime }> | undefined;
const open = () =>
  (lab ??= (async () => {
    const dir = await mkdtemp(join(tmpdir(), 'result-read-'));
    const runtime = await createRuntime(dir, {
      models: scripted(),
      modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
      dreamGenerate: async () => '{"notes":[],"reason":"none"}',
      webRead: {
        resolve: async () => [{ address: '93.184.215.14', family: 4 }],
        fetchImpl: async () =>
          new Response(PAGE, { status: 200, headers: { 'content-type': 'text/html' } }),
      },
    } as unknown as Parameters<typeof createRuntime>[1]);
    return { dir, runtime };
  })());
after(async () => {
  if (!lab) return;
  const { dir, runtime } = await lab;
  await runtime.close();
  await rm(dir, { recursive: true, force: true });
});

test(
  'a long web page reaches the bot as a head and a handle; result_read returns the rest in a later request and labels that request untrusted',
  { timeout: 60_000 },
  async () => {
    const { runtime } = await open();
    const bot = runtime.createBot({ name: `Reader ${randomUUID().slice(0, 6)}` }, 'owner');
    const chat = await runtime.createChat(bot.id);
    const say = async (text: string, where = chat) => {
      await (
        await runtime.submit(where.id, text, randomUUID(), null, {
          source: 'owner',
          words: 'person',
          account: 'owner',
        })
      ).wait(ctx);
      return runtime.store.latestRun(where.id)!;
    };

    const first = await say('Fetch the long page');
    assert.ok(seen.handle, 'the stub gave the model a handle');
    assert.match(seen.latest, /\[Long result: the first 8000 of \d+ characters are shown\./);
    assert.doesNotMatch(seen.latest, /w3999/);
    assert.ok(seen.latest.length < 9_500);
    assert.equal(runtime.store.readLabels(first.rootRunId)?.integrity, 'untrusted');

    const second = await say('More of it please');
    assert.ok(seen.readBack, 'result_read answered');
    const [header, ...body] = seen.readBack!.split('\n');
    assert.match(header!, /<tool_result tool="result_read" source="tool" trust="untrusted">/);
    assert.match(body.join('\n'), /w2000/);
    assert.doesNotMatch(body.join('\n'), /w0100/);
    const labels = runtime.store.readLabels(second.rootRunId);
    assert.equal(labels?.integrity, 'untrusted', 'reading outside content back is outside content');
    assert.equal(labels!.sources[0]!.kind, 'web');

    seen.readBack = null;
    await say('More of it please', await runtime.createChat(bot.id));
    assert.match(seen.readBack!, /No long result in this conversation has that handle/);
    assert.doesNotMatch(seen.readBack!, /w2000/, 'a handle works only in its own conversation');
  },
);
