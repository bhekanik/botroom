import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import {
  renderInRouter,
  renderWorkspace,
  stubFetch,
  v1Error,
  workspaceValue,
  BOT,
} from '../workspace/harness';
import { GroupComposer } from '@/groups/GroupComposer';
import { GroupView } from '@/groups/GroupView';
import { composerKey, drafts } from '@/data';
import { composerBridge } from '@/voice';
import { parseState } from '@/data/schema';

vi.mock('@/faces/BotFace', () => ({
  BotFace: ({ label }: { label?: string }) => <span data-face={label ?? ''} />,
}));
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  drafts.clear();
  vi.unstubAllGlobals();
});

const state = parseState({
  bots: [{ ...BOT, id: 'chef', name: 'Chef' }],
  groups: [
    {
      id: 'g1',
      name: 'Weekend',
      owner: 'Bhekani',
      mine: true,
      persistent: false,
      archived: false,
      created: 1,
      lastActivity: 1,
      revision: 1,
      people: [{ key: 'owner', name: 'Bhekani', you: true }],
      bots: ['chef'],
      preview: '',
      unread: 0,
    },
  ],
  attention: { context: 'session-a', chats: [], received: [], unread: [], items: [] },
});
const MESSAGES = '/api/v1/groups/g1/messages';
const composer = () => (
  <GroupComposer
    group={state.groups[0]!}
    bots={[{ id: 'chef', name: 'Chef' }]}
    placeholder="Message"
    onSent={() => {}}
  />
);
const box = () => screen.getByRole('textbox') as HTMLTextAreaElement;

test('a reply from the transcript is quoted in the message, and cannot change an unconfirmed one', async () => {
  const { posts } = stubFetch((path) => {
    if (path.startsWith('/api/v1/groups/g1/transcript'))
      return {
        group: { id: 'g1', name: 'Weekend', revision: 1 },
        items: ['Soup on Friday', 'Pie on Sunday'].map((body, index) => ({
          kind: 'person',
          id: `m${index + 1}`,
          at: '2026-11-01T10:00:00Z',
          author: 'account:n',
          authorName: 'Naledi',
          you: false,
          botId: null,
          body,
          failed: null,
          addressed: [],
        })),
        status: [],
        queued: [],
        retry: [],
        readThrough: 2,
      };
    if (path === MESSAGES) return v1Error('Cannot connect', 500, 'internal');
    return {};
  });
  await renderInRouter(<GroupView groupId="g1" />, workspaceValue(state), '/g/g1');
  const replies = await screen.findAllByRole('button', { name: 'Reply' });
  fireEvent.click(replies[0]!);
  expect(screen.getByText('Replying to Naledi')).toBeTruthy();
  expect(document.activeElement).toBe(box());
  fireEvent.change(box(), { target: { value: 'yes please' } });
  fireEvent.keyDown(box(), { key: 'Enter' });
  await screen.findByRole('alert');
  fireEvent.click(replies[1]!);
  const quoted = screen.getByText('Replying to Naledi').parentElement!;
  expect(within(quoted).getByText('Soup on Friday')).toBeTruthy();
  expect(posts().find((call) => call.path === MESSAGES)!.body).toMatchObject({
    content: 'yes please',
    replyTo: { entryId: 'm1', messageIndex: 0 },
  });
});

test('words sent by voice leave the typed draft in the box', async () => {
  const { posts } = stubFetch((path) => (path === MESSAGES ? { id: 1, addressed: ['chef'] } : {}));
  renderWorkspace(composer(), workspaceValue(state));
  fireEvent.change(box(), { target: { value: 'half a thought' } });
  await act(async () => {
    expect(await composerBridge.send('what is for dinner')).toBe(true);
  });
  expect(posts().find((call) => call.path === MESSAGES)!.body).toMatchObject({
    content: 'what is for dinner',
  });
  expect(box().value).toBe('half a thought');
});

test('a draft written from outside lands in the box until the message is waiting to be confirmed', async () => {
  stubFetch((path) => (path === MESSAGES ? v1Error('Too long', 400) : {}));
  renderWorkspace(composer(), workspaceValue(state));
  act(() => drafts.set(composerKey('group:g1'), 'from outside'));
  expect(box().value).toBe('from outside');
  fireEvent.keyDown(box(), { key: 'Enter' });
  await screen.findByRole('alert');
  act(() => drafts.set(composerKey('group:g1'), 'too late'));
  expect(box().value).toBe('from outside');
  fireEvent.click(screen.getByRole('button', { name: 'Edit message' }));
  fireEvent.change(box(), { target: { value: 'shorter' } });
  expect(box().value).toBe('shorter');
  expect(screen.queryByRole('alert')).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(box()));
});

test('a message that was never confirmed can be edited and cleared, also after a reload', async () => {
  stubFetch((path) => (path === MESSAGES ? v1Error('Down', 503) : {}));
  const first = renderWorkspace(composer(), workspaceValue(state));
  fireEvent.change(box(), { target: { value: 'plan lunch' } });
  fireEvent.keyDown(box(), { key: 'Enter' });
  await screen.findByRole('button', { name: 'Edit message' });
  first.unmount();
  renderWorkspace(composer(), workspaceValue(state));
  expect(screen.getByRole('button', { name: 'Send again' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Edit message' }));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(box().value).toBe('plan lunch');
  fireEvent.change(box(), { target: { value: '' } });
  expect(box().value).toBe('');
  expect(screen.queryByRole('button', { name: 'Send again' })).toBeNull();
});
