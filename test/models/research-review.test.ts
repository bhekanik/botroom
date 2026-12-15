import test from 'node:test';
import assert from 'node:assert/strict';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import type { AssistantMessage, Context, AssistantMessageEvent } from '@earendil-works/pi-ai';
import { researchTurn, reviewResearch } from '../../server/models/research-review.ts';
import type { PiModel } from '../../server/models/model-ref.ts';
import { fake } from '../support/fake.ts';

const request = { role: 'user' as const, content: 'Compare plans', timestamp: 1 };
const result = (toolName: string, text: string, isError = false) => ({
  role: 'toolResult' as const,
  toolName,
  isError,
  toolCallId: toolName,
  timestamp: 2,
  content: [{ type: 'text' as const, text }],
});
const context = {
  messages: [
    request,
    result('web_read', 'old'),
    request,
    result('web_search', 'snippet'),
    result('web_read', 'failed', true),
    result('web_read', 'Basic costs £20'),
    result('mail_read', 'private'),
  ],
};
const draft = '**Basic** costs £20\n| Pro | £25 |';

function streamOf(message: AssistantMessage) {
  const stream = createAssistantMessageEventStream();
  stream.push({ type: 'done', reason: 'stop', message });
  stream.end(message);
  return stream;
}
async function review(
  unsupported: (string | number)[],
  input: Context = context,
  signal?: AbortSignal,
) {
  const turn = researchTurn(input)!;
  const answer = fake<AssistantMessage>({
    role: 'assistant',
    stopReason: 'stop',
    content: [{ type: 'text', text: draft }],
  });
  const events: AssistantMessageEvent[] = [];
  for await (const event of reviewResearch(
    turn,
    streamOf(answer),
    fake<PiModel>({}),
    {
      getModel: () => undefined,
      streamSimple: () =>
        streamOf(
          fake<AssistantMessage>({
            stopReason: 'toolUse',
            content: [
              {
                type: 'toolCall',
                name: 'check_sources',
                id: 'check',
                arguments: { unsupported },
              },
            ],
          }),
        ),
    },
    signal,
  ))
    events.push(event);
  assert.equal(events.length, 1);
  const last = events[0]!;
  assert.equal(last.type, 'done');
  const part = last.message.content[0]!;
  assert.equal(part.type, 'text');
  return part.text;
}

test('source review only considers observations from the current request', () => {
  assert.deepEqual(researchTurn(context)?.sources, [result('web_read', 'Basic costs £20')]);
  assert.equal(researchTurn({ messages: [...context.messages, request] }), null);
});
test('review flags unsupported rows before delivery and preserves supported answers', async () => {
  assert.equal(await review([2, 2]), '**Basic** costs £20\n| **Unverified** — Pro | £25 |');
  assert.equal(await review([]), draft);
  assert.equal(await review([1]), '**Unverified** — ' + draft);
});
test('missing evidence and invalid reviews produce a visible warning', async () => {
  for (const verdict of [[3], ['invalid'], [0]])
    assert.match(await review(verdict), /^\*\*Unverified/);
  assert.match(
    await review([], { messages: [request, result('web_search', 'snippet')] }),
    /^\*\*Unverified/,
  );
});
test('cancellation never publishes a draft', async () => {
  await assert.rejects(review([], context, AbortSignal.abort()), { name: 'AbortError' });
});

test('a continued request keeps its source pages and ignores a rejected contact question', () => {
  const continuation = {
    ...request,
    content: "Botroom slice 2 of the person's request (automatic continuation, not a new request).",
  };
  const messages = [
    ...context.messages,
    continuation,
    result('ask_user', '{"status":"try_another_provider"}'),
  ];
  assert.deepEqual(researchTurn({ messages })?.sources, [result('web_read', 'Basic costs £20')]);
  assert.equal(
    researchTurn({ messages: [...messages, result('ask_user', '{"status":"ask_in_reply"}')] }),
    null,
  );
});

test('a spreadsheet receipt and readback can confirm delivery in this request', () => {
  const receipt = result('sheet_create', 'New sheet link');
  const readback = result('sheet_read', 'Comparison rows');
  const messages = [...context.messages, result('sheet_read', 'Older sheet'), receipt, readback];
  assert.deepEqual(researchTurn({ messages })?.sources, [
    result('web_read', 'Basic costs £20'),
    receipt,
    readback,
  ]);
});
