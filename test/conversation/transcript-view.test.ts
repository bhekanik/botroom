import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultViewEntries } from '../../server/conversation/record/transcript-view.ts';

const call = (id: string, name: string, args: unknown) => ({
  type: 'toolCall',
  id,
  name,
  arguments: args,
});
const result = (id: string, text: string) => ({
  id: `r-${id}`,
  kind: 'pi.tool',
  model: [{ role: 'toolResult', toolCallId: id, timestamp: 20, content: [{ type: 'text', text }] }],
});

test('the default view marks when a bot changed a preference, and keeps nothing it wrote', () => {
  const entries = [
    {
      id: 1,
      kind: 'pi.assistant',
      model: [
        {
          role: 'assistant',
          timestamp: 10,
          content: [
            { type: 'thinking', thinking: 'private thought' },
            call('c1', 'set_responsibility', { responsibility: 'private words' }),
            call('c2', 'mail_search', { query: 'private query' }),
          ],
        },
      ],
    },
    result('c1', 'private result'),
    result('c2', 'private mail'),
  ];
  const shown = defaultViewEntries(entries);
  assert.deepEqual(shown, [
    {
      id: 1,
      kind: 'pi.assistant',
      model: [
        {
          role: 'assistant',
          timestamp: 10,
          content: [call('c1', 'set_responsibility', {})],
        },
      ],
    },
    {
      id: 'r-c1',
      kind: 'pi.tool',
      model: [{ role: 'toolResult', toolCallId: 'c1', timestamp: 20, content: [] }],
    },
  ]);
  assert.doesNotMatch(JSON.stringify(shown), /private/);
});

test('a reply that also changed a preference keeps its words and the mark', () => {
  const [shown] = defaultViewEntries([
    {
      id: 1,
      kind: 'pi.assistant',
      model: [
        {
          role: 'assistant',
          timestamp: 10,
          content: [{ type: 'text', text: 'Done.' }, call('c1', 'rename_self', { name: 'Pip' })],
        },
      ],
    },
  ]);
  assert.deepEqual(shown?.model, [
    {
      role: 'assistant',
      timestamp: 10,
      content: [{ type: 'text', text: 'Done.' }, call('c1', 'rename_self', {})],
    },
  ]);
});

const searchEntries = (outputs: Record<string, { text: string; isError?: boolean }>) => [
  {
    id: 1,
    kind: 'pi.assistant',
    model: [
      {
        role: 'assistant',
        timestamp: 10,
        content: Object.keys(outputs).map((id) =>
          call(id, 'web_search', { query: `private query ${id}` }),
        ),
      },
    ],
  },
  ...Object.entries(outputs).map(([id, { text, isError }]) => ({
    id: `r-${id}`,
    kind: 'pi.tool',
    model: [
      {
        role: 'toolResult',
        toolCallId: id,
        timestamp: 20,
        ...(isError ? { isError } : {}),
        content: [{ type: 'text', text }],
      },
    ],
  })),
];

test('the default view marks a search that found no key, with its resumable flag and nothing the bot wrote', () => {
  const shown = defaultViewEntries(
    searchEntries({
      c1: {
        text: JSON.stringify({
          status: 'no_key',
          query: 'private query c1',
          provider: 'tavily',
          resumable: true,
          message: 'private message',
        }),
      },
      c2: {
        text: JSON.stringify({ status: 'no_key', query: 'private query c2', reason: 'unreadable' }),
      },
    }),
  );
  assert.deepEqual(shown, [
    {
      id: 1,
      kind: 'pi.assistant',
      model: [
        {
          role: 'assistant',
          timestamp: 10,
          content: [call('c1', 'web_search', {}), call('c2', 'web_search', {})],
        },
      ],
    },
    {
      id: 'r-c1',
      kind: 'pi.tool',
      model: [
        {
          role: 'toolResult',
          toolCallId: 'c1',
          timestamp: 20,
          content: [{ type: 'text', text: '{"status":"no_key","resumable":true}' }],
        },
      ],
    },
    {
      id: 'r-c2',
      kind: 'pi.tool',
      model: [
        {
          role: 'toolResult',
          toolCallId: 'c2',
          timestamp: 20,
          content: [{ type: 'text', text: '{"status":"no_key"}' }],
        },
      ],
    },
  ]);
  assert.doesNotMatch(JSON.stringify(shown), /private|tavily|unreadable/);
});

test('the default view keeps no mark for a search that ran, failed or is not one', () => {
  const shown = defaultViewEntries(
    searchEntries({
      c1: { text: `${JSON.stringify({ status: 'ok', query: 'q', results: [] })}\nfenced` },
      c2: { text: JSON.stringify({ status: 'no_key', query: 'q' }), isError: true },
      c3: { text: 'not json' },
      c4: { text: JSON.stringify({ status: 'over_cap', query: 'q' }) },
    }),
  );
  assert.deepEqual(shown, []);
  const other = defaultViewEntries([
    {
      id: 1,
      kind: 'pi.assistant',
      model: [{ role: 'assistant', timestamp: 10, content: [call('c1', 'mail_search', {})] }],
    },
    {
      id: 2,
      kind: 'pi.tool',
      model: [
        {
          role: 'toolResult',
          toolCallId: 'c1',
          timestamp: 20,
          content: [{ type: 'text', text: JSON.stringify({ status: 'no_key' }) }],
        },
      ],
    },
  ]);
  assert.deepEqual(other, []);
});

test('the default view hides a preparation failure superseded by a steering follow-up, but keeps genuine failures', () => {
  const superseded = defaultViewEntries([
    {
      id: 1,
      kind: 'botroom.input',
      model: [{ role: 'user', timestamp: 10, content: [{ type: 'text', text: 'Update' }] }],
    },
    {
      id: 2,
      kind: 'pi.assistant',
      model: [
        {
          role: 'assistant',
          timestamp: 15,
          errorMessage: 'Private input preparation failed; no provider request was sent.',
          content: [],
        },
      ],
    },
    {
      id: 3,
      kind: 'botroom.steer',
      model: [
        { role: 'user', timestamp: 16, content: [{ type: 'text', text: 'More context here' }] },
      ],
    },
    {
      id: 4,
      kind: 'pi.assistant',
      model: [{ role: 'assistant', timestamp: 20, content: [{ type: 'text', text: 'Got it.' }] }],
    },
  ]);
  assert.deepEqual(
    superseded.map((entry) => entry.id),
    [1, 3, 4],
  );

  const genuine = defaultViewEntries([
    {
      id: 10,
      kind: 'botroom.input',
      model: [{ role: 'user', timestamp: 10, content: [{ type: 'text', text: 'Check brief' }] }],
    },
    {
      id: 11,
      kind: 'pi.assistant',
      model: [
        {
          role: 'assistant',
          timestamp: 15,
          errorMessage: 'Private input preparation failed; no provider request was sent.',
          content: [],
        },
      ],
    },
  ]);
  assert.deepEqual(
    genuine.map((entry) => entry.id),
    [10, 11],
  );
});
