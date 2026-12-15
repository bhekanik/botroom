import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { Composer } from '@/chat/Composer';
import { drafts, composerKey } from '@/data/drafts';
import {
  acceptedSend,
  isSend,
  renderInRouter,
  snapshot,
  stubFetch,
  workspaceValue,
} from './harness';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  drafts.delete(composerKey('here'));
  drafts.delete(composerKey('bot'));
});

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

test('a 500 on send keeps the message and Send again resubmits it with the same requestId', async () => {
  let messages = 0;
  const { calls } = stubFetch((path, body) =>
    isSend(path)
      ? ++messages === 1
        ? json({ error: { code: 'internal', message: 'Internal error.' } }, 500)
        : acceptedSend(path, body)
      : {},
  );
  await renderInRouter(<Composer />, workspaceValue(snapshot()));
  fireEvent.change(screen.getByLabelText('Message Researcher'), {
    target: { value: 'Plant the beans' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(await screen.findByText('Couldn’t send. Your message is still here.')).toBeTruthy();
  expect((screen.getByLabelText('Message Researcher') as HTMLTextAreaElement).value).toBe(
    'Plant the beans',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Send again' }));
  await waitFor(() => expect(calls.filter((c) => isSend(c.path))).toHaveLength(2));
  const [first, second] = calls.filter((c) => isSend(c.path)) as {
    body: { operationId: string; text: string };
  }[];
  expect(second!.body).toEqual(first!.body);
  await waitFor(() =>
    expect((screen.getByLabelText('Message Researcher') as HTMLTextAreaElement).value).toBe(''),
  );
  expect(screen.queryByText(/Couldn’t/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Send again' })).toBeNull();
  expect(calls.filter((c) => isSend(c.path))).toHaveLength(2);
});
