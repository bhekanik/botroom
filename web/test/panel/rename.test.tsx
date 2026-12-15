import { fireEvent, screen, waitFor } from '@testing-library/react';
import { snapshot, renderWorkspace, stubFetch, workspaceValue, BOT } from '../workspace/harness';
import { MentionsSheet } from '@/panel/MentionsSheet';
import { type Mention } from '@/panel/name-api';
import { parseState } from '@/data/schema';

vi.mock('@/faces/BotFace', () => ({
  BotFace: ({ label }: { label?: string }) => <span data-face={label ?? ''} />,
}));
afterEach(() => {
  vi.unstubAllGlobals();
});

const bot = parseState({ bots: [BOT] }).bots[0]!;
const mention = (over: Partial<Mention> = {}): Mention => ({
  kind: 'responsibility',
  id: 'planner',
  botId: 'planner',
  label: 'Planner’s instructions',
  editable: true,
  before: 'Ask Researcher for sources.',
  after: 'Ask Scholar for sources.',
  count: 1,
  lines: [{ before: 'Ask Researcher for sources.', after: 'Ask Scholar for sources.' }],
  ...over,
});
const mentions = [
  mention(),
  mention({
    kind: 'schedule',
    id: 's1',
    label: 'Planner’s schedule',
    before: 'Ping Researcher',
    after: 'Ping Scholar',
    lines: [{ before: 'Ping Researcher', after: 'Ping Scholar' }],
  }),
];

test('applies only the reviewed mentions, with the text the owner saw, once', async () => {
  const { posts } = stubFetch((path, body) => {
    if (path.startsWith('/api/v1/bots/bot/mentions?')) return { data: { mentions } };
    if (path === '/api/v1/bots/bot/mentions/apply')
      return {
        data: {
          applied: (body as { items: { kind: string; id: string }[] }).items.map((item, i) => ({
            ...item,
            botId: 'planner',
            auditId: 20 + i,
            revision: 20 + i,
          })),
          mentions: [],
        },
      };
    return {};
  });
  const onApplied = vi.fn();
  const scholar = { ...bot, name: 'Scholar', formerNames: ['Researcher'] };
  renderWorkspace(
    <MentionsSheet
      bot={scholar}
      formerName="Researcher"
      initial={mentions}
      open
      onOpenChange={() => {}}
      onApplied={onApplied}
    />,
    workspaceValue(snapshot()),
  );
  expect(await screen.findByText('Planner’s instructions')).toBeTruthy();
  fireEvent.click(screen.getByRole('switch', { name: 'Update Planner’s schedule' }));
  const update = screen.getByRole('button', { name: 'Update 1 mention' });
  fireEvent.click(update);
  fireEvent.click(update);
  await waitFor(() => expect(onApplied).toHaveBeenCalledWith([]));
  const applies = posts().filter((p) => p.path === '/api/v1/bots/bot/mentions/apply');
  expect(applies).toHaveLength(1);
  expect(applies[0]!.body).toMatchObject({
    formerName: 'Researcher',
    items: [{ kind: 'responsibility', id: 'planner', before: 'Ask Researcher for sources.' }],
  });
});
