import { afterEach, expect, test, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { GreetingQuickReplies } from '@/chat/GreetingQuickReplies';
import {
  acceptedSend,
  renderInRouter,
  snapshot,
  stubFetch,
  workspaceValue,
} from '../workspace/harness';

afterEach(() => {
  vi.unstubAllGlobals();
});

test('PA greeting quick replies send the chosen opening action immediately', async () => {
  const sent: { path: string; body: unknown }[] = [];
  stubFetch((path, body) => {
    if (path.endsWith('/messages')) {
      sent.push({ path, body });
      return acceptedSend(path, body);
    }
    return {};
  });
  const value = workspaceValue(snapshot());
  await renderInRouter(
    <GreetingQuickReplies bot={{ id: 'pa', name: 'PA' }} chatId="chat-pa" />,
    value,
    '/',
  );

  const emailBtn = screen.getByRole('button', { name: 'Watch my email' });
  expect(screen.getByRole('button', { name: 'Check my calendar for clashes' })).toBeTruthy();
  fireEvent.click(emailBtn);

  await waitFor(() => expect(sent.length).toBe(1));
  expect(sent[0]?.path).toBe('/api/v1/chats/chat-pa/messages');
  expect((sent[0]?.body as { text?: string })?.text).toMatch(/watch my email/i);
  await waitFor(() => expect(value.refresh).toHaveBeenCalled());
});

test('a lost receipt lets the person retry the same quick reply without sending a second request', async () => {
  const attempts: unknown[] = [];
  stubFetch((path, body) => {
    if (!path.endsWith('/messages')) return {};
    attempts.push(body);
    if (attempts.length === 1) throw new Error('Connection lost');
    return acceptedSend(path, body);
  });
  const value = workspaceValue(snapshot());
  await renderInRouter(
    <GreetingQuickReplies bot={{ id: 'pa', name: 'PA' }} chatId="chat-pa" />,
    value,
    '/',
  );
  const email = screen.getByRole('button', { name: /watch my email/i });
  fireEvent.click(email);
  fireEvent.click(email);
  expect((await screen.findByRole('alert')).textContent).toMatch(/confirm/i);
  fireEvent.click(screen.getByRole('button', { name: /try again/i }));
  await waitFor(() => expect(value.refresh).toHaveBeenCalled());
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
  expect(screen.queryByRole('alert')).toBeNull();
});

test('a greeting reply with a confirmed receipt refreshes the chat without asking for another send', async () => {
  let operation: ReturnType<typeof acceptedSend> | undefined;
  const { calls } = stubFetch((path, body) => {
    if (path.endsWith('/messages')) {
      operation = acceptedSend(path, body);
      throw new Error('Response lost');
    }
    if (path === `/api/v1/operations/${operation?.operationId}`) return operation;
    return {};
  });
  const value = workspaceValue(snapshot());
  await renderInRouter(
    <GreetingQuickReplies bot={{ id: 'pa', name: 'PA' }} chatId="chat-pa" />,
    value,
    '/',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Start a daily brief' }));
  await waitFor(() => expect(value.refresh).toHaveBeenCalled());
  expect(calls.filter((call) => call.path.endsWith('/messages'))).toHaveLength(1);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Start a daily brief' })).toBeNull();
});

test('a quick reply problem can be dismissed, and pressing the reply again is the same request', async () => {
  const attempts: unknown[] = [];
  stubFetch((path, body) => {
    if (!path.endsWith('/messages')) return {};
    attempts.push(body);
    if (attempts.length === 1) throw new Error('Connection lost');
    return acceptedSend(path, body);
  });
  await renderInRouter(
    <GreetingQuickReplies bot={{ id: 'pa', name: 'PA' }} chatId="chat-pa" />,
    workspaceValue(snapshot()),
    '/',
  );
  fireEvent.click(screen.getByRole('button', { name: /watch my email/i }));
  fireEvent.click(await screen.findByRole('button', { name: 'Dismiss this problem' }));
  expect(screen.queryByRole('alert')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /watch my email/i }));
  await waitFor(() => expect(attempts).toHaveLength(2));
  expect(attempts[1]).toEqual(attempts[0]);
});
