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
import { parseState } from '@/data/schema';

vi.mock('@/faces/BotFace', () => ({
  BotFace: ({ label }: { label?: string }) => <span data-face={label ?? ''} />,
}));
beforeEach(() => {
  try {
    localStorage.clear();
  } catch {}
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const CHEF = { ...BOT, id: 'chef', name: 'Chef' };
const PLANNER = { ...BOT, id: 'planner', name: 'Weekend Planner' };
const group = (bots: string[]) => ({
  id: 'g1',
  name: 'Weekend at Mum’s',
  owner: 'Bhekani',
  mine: true,
  persistent: false,
  archived: false,
  created: 1,
  lastActivity: 1,
  revision: 1,
  people: [
    { key: 'owner', name: 'Bhekani', you: true },
    { key: 'account:n', name: 'Naledi', you: false },
  ],
  bots,
  preview: '',
  unread: 0,
});

describe('sending to a group', () => {
  test('Send posts once with one requestId, even on double Enter', async () => {
    let release: () => void = () => {};
    const { posts } = stubFetch((path) =>
      path === '/api/v1/groups/g1/messages'
        ? new Promise((resolve) => {
            release = () => resolve({ id: 1, addressed: ['chef'] });
          })
        : {},
    );
    const state = parseState({ bots: [CHEF], groups: [group(['chef'])] });
    const onSent = vi.fn();
    renderWorkspace(
      <GroupComposer
        group={state.groups[0]!}
        bots={[{ id: 'chef', name: 'Chef' }]}
        placeholder="Message"
        onSent={onSent}
      />,
      workspaceValue(state),
    );
    const field = screen.getByRole('textbox');
    fireEvent.change(field, { target: { value: 'plan dinners' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.keyDown(field, { key: 'Enter' });
    await act(async () => {
      release();
    });
    await waitFor(() => expect(onSent).toHaveBeenCalledTimes(1));
    expect(posts().filter((c) => c.path === '/api/v1/groups/g1/messages')).toHaveLength(1);
    expect(posts()[0]!.body).toMatchObject({
      content: 'plan dinners',
      addressed: ['chef'],
      operationId: expect.any(String),
    });
  });

  test('words typed while a message goes out stay out of it, and come back with it when it fails', async () => {
    let answer = (_: Response | PromiseLike<Response>) => {};
    const bodies: { content: string; operationId: string }[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).includes('/groups/g1/messages')) return Response.json({ data: {} });
      bodies.push(JSON.parse(String(init?.body)));
      return new Promise<Response>((resolve) => {
        answer = resolve;
      });
    });
    const state = parseState({ bots: [CHEF], groups: [group(['chef'])] });
    const onSend = vi.fn();
    renderWorkspace(
      <GroupComposer
        group={state.groups[0]!}
        bots={[{ id: 'chef', name: 'Chef' }]}
        placeholder="Message"
        onSent={() => {}}
        onSend={onSend}
      />,
      workspaceValue(state),
    );
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: 'plan dinners' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(field.value).toBe('');
    expect(onSend).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'sending', text: 'plan dinners' }),
    );
    fireEvent.change(field, { target: { value: 'and a cake' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(bodies).toHaveLength(1);
    await act(async () =>
      answer(
        Response.json(
          { error: { code: 'internal', message: 'Cannot connect', retryable: true } },
          { status: 500 },
        ),
      ),
    );
    await screen.findByRole('alert');
    expect(field.value).toBe('plan dinners\nand a cake');
    expect(onSend).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'failed' }));
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[1]).toEqual(bodies[0]);
    await act(async () => answer(Response.json({ data: { id: 7, addressed: [] } })));
    await waitFor(() => expect(field.value).toBe('and a cake'));
    expect(onSend).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'accepted', itemId: 'm7' }),
    );
  });

  test('a failed send keeps the text and retries with the same requestId', async () => {
    let fail = true;
    const { posts } = stubFetch((path) =>
      path === '/api/v1/groups/g1/messages'
        ? fail
          ? v1Error('Cannot connect', 500, 'internal')
          : { id: 1, addressed: [] }
        : {},
    );
    const state = parseState({ bots: [CHEF], groups: [group(['chef'])] });
    renderWorkspace(
      <GroupComposer
        group={state.groups[0]!}
        bots={[{ id: 'chef', name: 'Chef' }]}
        placeholder="Message"
        onSent={() => {}}
      />,
      workspaceValue(state),
    );
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: 'hello' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(field.value).toBe('hello');
    fail = false;
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() =>
      expect(posts().filter((c) => c.path === '/api/v1/groups/g1/messages')).toHaveLength(2),
    );
    const [first, second] = posts().filter((c) => c.path === '/api/v1/groups/g1/messages');
    expect((second!.body as { operationId: string }).operationId).toBe(
      (first!.body as { operationId: string }).operationId,
    );
    await waitFor(() => expect(field.value).toBe(''));
  });
});

describe('guarded group actions (D-UI-152)', () => {
  const setup = async () => {
    const { GroupPanelSlot } = await import('@/groups/GroupPanel');
    const stub = stubFetch(() => ({ ok: true }));
    const state = parseState({ bots: [CHEF, PLANNER], groups: [group(['chef', 'planner'])] });
    await renderInRouter(
      <GroupPanelSlot groupId="g1" />,
      workspaceValue(state),
      '/b/bot/c/here?panel=group',
    );
    await screen.findByRole('complementary', { name: 'Group' });
    return stub;
  };
  const dialog = async () => within(await screen.findByRole('alertdialog'));
  const members = (posts: () => { path: string; body: unknown }[]) =>
    posts().filter(
      (c) => c.path === '/api/v1/groups/g1/members' || c.path === '/api/v1/groups/g1/leave',
    );

  test('removing a person asks first: Keep posts nothing; Remove posts once', async () => {
    const { posts } = await setup();
    const trigger = screen.getAllByRole('button', { name: 'Remove' })[0]!;
    fireEvent.click(trigger);
    fireEvent.click((await dialog()).getByRole('button', { name: 'Keep' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(members(posts)).toHaveLength(0);
    fireEvent.click(trigger);
    fireEvent.click((await dialog()).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(members(posts)).toHaveLength(1));
    expect(members(posts)[0]).toMatchObject({
      path: '/api/v1/groups/g1/members',
      body: { person: 'account:n', add: false, operationId: expect.any(String) },
    });
  });
});
