import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { BotMessage, UserMessage } from '@/chat/MessageRows';
import { renderInRouter, snapshot, stubFetch as rawStub, v1Error, workspaceValue } from './harness';
import { knowledgeNote } from '../panel/knowledge-fixtures';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => vi.unstubAllGlobals());
const stubFetch = (respond: Parameters<typeof rawStub>[0]) => {
  const stub = rawStub(respond);
  return { ...stub, posts: () => stub.calls.filter((call) => call.body !== undefined) };
};

const TEXT = 'Here is a plan.\n\n```python\nprint("hi")\n```';
const reply = (props: Partial<Parameters<typeof BotMessage>[0]> = {}) => (
  <BotMessage
    botId="bot"
    botName="Researcher"
    chatId="here"
    text={TEXT}
    date={null}
    receivedId={5}
    runStart
    entryId={9}
    latest
    canRegenerate
    {...props}
  />
);
const base = () =>
  snapshot({
    chats: [
      {
        id: 'here',
        botId: 'bot',
        title: 'Garden',
        parentId: null,
        created: '2026-11-01T00:00:00Z',
        busy: false,
        lastRunStatus: 'completed',
        access: { mine: true },
        conversationModel: {
          override: null,
          effective: { provider: 'openai', model: 'gpt-5.5' },
          revision: 2,
        },
      },
    ],
  });
const notice = () => document.querySelector('[data-slot="toast"]');
const row = (name = 'Actions on this message') => screen.getAllByRole('group', { name }).at(-1)!;

test('Regenerate asks the retry operation once, with regenerate:true, and a refusal is said with Try again (nothing pretends it ran)', async () => {
  let attempt = 0;
  const { posts } = stubFetch((path) => {
    if (path !== '/api/v1/chats/here/retry') return {};
    return ++attempt === 1 ? v1Error('Only the latest reply can be retried.') : { data: { id: 3 } };
  });
  const refresh = vi.fn(async () => {});
  await renderInRouter(reply(), workspaceValue(base(), { refresh }));
  const button = within(row()).getByRole('button', { name: 'Regenerate' });
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() =>
    expect(notice()?.textContent).toMatch(
      /Couldn’t regenerate\. Only the latest reply can be retried\./,
    ),
  );
  expect(posts()).toHaveLength(1);
  expect(posts()[0]!.body).toMatchObject({ regenerate: true });
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(posts()).toHaveLength(2));
  expect((posts()[1]!.body as { operationId: string }).operationId).not.toBe(
    (posts()[0]!.body as { operationId: string }).operationId,
  );
});

test('the memory sheet saves into the chat it was opened in, even if another is open by the time it is sent', async () => {
  const { posts } = stubFetch(() => ({
    data: knowledgeNote({
      id: 'n1',
      title: 'Here is a plan.',
      body: TEXT,
      sources: [{ chatId: 'here', entryId: 9, timestamp: null }],
      citation: 'knowledge:n1@1',
    }),
  }));
  const state = base();
  const view = await renderInRouter(reply(), workspaceValue(state));
  fireEvent.click(within(row()).getByRole('button', { name: 'More actions' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Save as memory' }));
  const dialog = await screen.findByRole('dialog', { name: 'Save as memory' });
  view.update(workspaceValue(state, { chatId: 'other', chat: null }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save memory' }));
  await waitFor(() => expect(posts()).toHaveLength(1));
  expect(posts()[0]!.path).toBe('/api/v1/chats/here/knowledge/notes');
});

const own = (props: Partial<Parameters<typeof UserMessage>[0]> = {}) => (
  <UserMessage
    text="plan my week"
    date={null}
    entryId={3}
    superseded={false}
    edited={false}
    latest
    canEdit
    {...props}
  />
);

test('Edit and resend posts the new words once; a refusal keeps them in the box and says why, and Send again resends them', async () => {
  let attempt = 0;
  const { posts } = stubFetch((path) => {
    if (path !== '/api/v1/chats/here/retry') return {};
    return ++attempt === 1 ? v1Error('Only the latest reply can be retried.') : { data: { id: 4 } };
  });
  const refresh = vi.fn(async () => {});
  await renderInRouter(own(), workspaceValue(base(), { refresh }));
  fireEvent.click(screen.getByRole('button', { name: 'Edit message' }));
  const box = screen.getByRole('textbox', { name: 'Edit your message' }) as HTMLTextAreaElement;
  fireEvent.change(box, { target: { value: 'plan my month' } });
  const send = within(screen.getByRole('form', { name: 'Edit message' })).getByRole('button', {
    name: 'Send',
  });
  fireEvent.click(send);
  fireEvent.click(send);
  await waitFor(() =>
    expect(notice()?.textContent).toMatch(/Couldn’t send your edit\. Only the latest reply/),
  );
  expect(posts()).toHaveLength(1);
  expect(posts()[0]!.body).toMatchObject({ content: 'plan my month' });
  expect((posts()[0]!.body as Record<string, unknown>).regenerate).toBeUndefined();
  expect(box.value).toBe('plan my month');
  fireEvent.click(
    within(screen.getByRole('form', { name: 'Edit message' })).getByRole('button', {
      name: 'Send',
    }),
  );
  await waitFor(() => expect(posts()).toHaveLength(2));
  expect(posts()[1]!.body).toMatchObject({ content: 'plan my month' });
  await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
});
