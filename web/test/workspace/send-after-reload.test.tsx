import { fireEvent, screen, waitFor } from '@testing-library/react';
import { DRAFTS_STORAGE_KEY, drafts } from '@/data/drafts';
import { STORAGE_KEY } from '@/data/composer-files';
import { Composer } from '@/chat/Composer';
import { isSend, renderWorkspace, snapshot, stubFetch, workspaceValue } from './harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => {
  vi.unstubAllGlobals();
  drafts.clear();
  sessionStorage.clear();
});

const KEY = '0f6b1a52-4c1d-4a8e-9d3e-5b7c2a1e8f90';
const TEXT = 'Book the table for Friday';
const isRead = (path: string) => path === `/api/v1/operations/${KEY}`;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const receipt = {
  data: {
    operationId: KEY,
    operation: 'chat.submit',
    chatId: 'here',
    admission: 'accepted',
    execution: 'running',
    native: { kind: 'run', runId: 'run-2' },
  },
  meta: { requestId: 'r', contractVersion: '1' },
};
const missing = {
  error: { code: 'not_found', message: 'Operation not found.', outcome: 'unknown' },
};

let reloads = 0;
function reloadMidSend() {
  const context = `reload-${++reloads}`;
  sessionStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      context,
      drafts: {
        here: {
          text: TEXT,
          revision: 3,
          files: [],
          pending: {
            signature: JSON.stringify([TEXT, []]),
            requestId: KEY,
            revision: 3,
            text: TEXT,
            attachmentIds: [],
          },
        },
      },
    }),
  );
  sessionStorage.setItem(
    DRAFTS_STORAGE_KEY,
    JSON.stringify({ context, drafts: { 'composer:here': TEXT } }),
  );
  drafts.setContext(context);
  const value = workspaceValue(
    snapshot({ attention: { context, chats: [], received: [], unread: [], items: [] } }),
  );
  renderWorkspace(<Composer />, value);
  return value;
}
const field = () =>
  screen.getByRole('textbox', { name: 'Message Researcher' }) as HTMLTextAreaElement;

test('a send that landed before the reload leaves the box empty and the transcript refreshed', async () => {
  const { calls } = stubFetch((path) => (isRead(path) ? json(200, receipt) : {}));
  const value = reloadMidSend();
  await waitFor(() => expect(field().value).toBe(''));
  expect(value.refresh).toHaveBeenCalled();
  expect(screen.queryByText(/didn’t go through|may have gone through/)).toBeNull();
  expect(calls.filter((call) => isSend(call.path))).toHaveLength(0);
});

test('a send that never landed keeps the draft and says so; sending it again reuses its key', async () => {
  const { calls } = stubFetch((path) =>
    isRead(path) ? json(404, missing) : isSend(path) ? json(202, receipt) : {},
  );
  reloadMidSend();
  expect(
    await screen.findByText('Your last message didn’t go through. It’s still here to send.'),
  ).toBeTruthy();
  expect(field().value).toBe(TEXT);
  fireEvent.keyDown(field(), { key: 'Enter' });
  await waitFor(() =>
    expect(
      calls
        .filter((call) => isSend(call.path))
        .map((call) => (call.body as { operationId: string }).operationId),
    ).toEqual([KEY]),
  );
  await waitFor(() => expect(field().value).toBe(''));
});
