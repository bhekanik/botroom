import { buildTranscript } from '@/transcript/transcript';
import { snapshot } from '../workspace/harness';

const say = (
  id: number,
  role: 'user' | 'assistant',
  text: string,
  at: number,
  extra: object = {},
) => ({
  id,
  ...extra,
  model: [{ role, content: role === 'user' ? text : [{ type: 'text', text }], timestamp: at }],
});
const chat = {
  id: 'here',
  botId: 'bot',
  title: 'G',
  parentId: null,
  created: '2026-11-01T00:00:00Z',
  busy: false,
  lastRunStatus: 'completed',
  access: { mine: true },
};

test('a completion check after an HTML visual keeps the Markdown answer visible', () => {
  const entries = [
    say(1, 'user', 'Compare these outings', 1000, { kind: 'botroom.input', data: { runId: 'r1' } }),
    {
      id: 2,
      model: [
        {
          role: 'assistant',
          content: [
            {
              type: 'toolCall',
              name: 'show_html',
              id: 'chart',
              arguments: { title: 'Prices', html: '<p>Chart</p>' },
            },
          ],
        },
      ],
    },
    {
      id: 3,
      model: [
        {
          role: 'toolResult',
          toolCallId: 'chart',
          content: [{ type: 'text', text: '{"shown":true}' }],
        },
      ],
    },
    say(4, 'assistant', '**Top pick: Lowveld National Botanical Garden.**', 2000),
    {
      id: 5,
      kind: 'botroom.input',
      data: {
        runId: 'r2',
        coordinator: true,
        continues: true,
        after: 'r1',
        keepPreviousReply: true,
      },
      model: [],
    },
    say(6, 'assistant', '', 4000),
  ];
  const rows = buildTranscript(
    snapshot({
      view: { entries, docs: {}, receipts: [{ id: 822, messageKey: JSON.stringify([4, 0]) }] },
      chats: [chat],
    }),
    'here',
    'bot',
    null,
  );
  expect(
    rows.filter((row) => row.kind === 'html' || row.kind === 'bot').map((row) => row.kind),
  ).toEqual(['html', 'bot']);
  expect(rows.find((row) => row.kind === 'bot')).toMatchObject({ receivedId: 822 });
});
