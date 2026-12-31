import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { Conversation } from '@/chat/Conversation';
import { PendingUserMessage } from '@/chat/MessageRows';
import { CHAT, renderInRouter, snapshot, stubFetch, workspaceValue } from '../workspace/harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const photo = { id: 'photo-1', name: 'warning.jpg', mime: 'image/jpeg', status: 'linked' };
const conversation = async (attachments?: unknown) => {
  stubFetch();
  await renderInRouter(
    <Conversation />,
    workspaceValue(
      snapshot({
        chats: [CHAT],
        view: {
          entries: [
            {
              id: 1,
              kind: 'botroom.input',
              data: { runId: 'run-1', token: 'token', ...(attachments ? { attachments } : {}) },
              model: [{ role: 'user', content: 'What does this mean?', timestamp: 1 }],
            },
          ],
          docs: {},
        },
      }),
    ),
  );
  return within(await screen.findByRole('article', { name: 'Your message' }));
};

test('a sent photo shows with its message and opens larger', async () => {
  const message = await conversation([photo]);
  const src = '/api/v1/resources/attachment%3Aphoto-1/content';
  expect(message.getByRole('img', { name: 'warning.jpg' }).getAttribute('src')).toBe(src);
  expect(message.getByText('What does this mean?')).toBeTruthy();
  fireEvent.click(message.getByRole('button', { name: 'View larger: warning.jpg' }));
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByRole('link', { name: 'Download warning.jpg' }).getAttribute('href')).toBe(src);
});

test('other files show by name, and a file that is gone says so', async () => {
  const message = await conversation([
    { id: 'doc', name: 'invoice.pdf', mime: 'application/pdf', status: 'linked' },
    { ...photo, status: 'expired' },
  ]);
  expect(message.getByRole('link', { name: 'Download invoice.pdf' })).toBeTruthy();
  expect(message.queryByRole('img')).toBeNull();
  expect(message.getByText('warning.jpg')).toBeTruthy();
  expect(message.getByText('No longer available')).toBeTruthy();
});

test('a photo that does not load keeps its name and a download', async () => {
  const message = await conversation([photo]);
  fireEvent.error(message.getByRole('img', { name: 'warning.jpg' }));
  await waitFor(() => expect(message.getByText('Couldn’t load this picture')).toBeTruthy());
  expect(message.getByRole('link', { name: 'Download warning.jpg' })).toBeTruthy();
});

test('a message without files has no file list', async () => {
  const message = await conversation();
  expect(message.queryByRole('list', { name: 'Files you sent' })).toBeNull();
});

test('the photo shows while the message is still sending', async () => {
  await renderInRouter(
    <PendingUserMessage text="Look" day={null} botName="Researcher" files={[photo]} />,
    workspaceValue(snapshot()),
  );
  const sending = within(screen.getByRole('article', { name: 'Your message, sending' }));
  expect(sending.getByRole('img', { name: 'warning.jpg' })).toBeTruthy();
});
