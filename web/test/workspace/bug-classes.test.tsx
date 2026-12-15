import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { ApprovalDecision } from '../../../contracts/schemas/decisions.ts';
import { composerKey, drafts } from '@/data/drafts';
import { ApprovalCard } from '@/chat/cards/ApprovalCards';
import { resetDecisions } from '@/decision-cards';
import { Composer } from '@/chat/Composer';
import { composerFiles } from '@/chat/use-composer-files';
import { composerBridge } from '@/voice/composer-bridge';
import {
  acceptedSend,
  isSend,
  renderWorkspace,
  snapshot,
  stubFetch,
  workspaceValue,
} from './harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => {
  vi.unstubAllGlobals();
  resetDecisions();
});

const approval = {
  id: 'a1',
  jobId: 'job-1',
  workerId: 'w',
  fingerprint: 'fp',
  status: 'pending',
  created: 1,
  review: { decision: 'ask', reason: 'Checked', flagged: [], command: null, level: 'full' },
  updated: 1,
  payload: {
    engine: 'codex',
    kind: 'command',
    workspaceId: 'scratch',
    details: { reason: 'Write the file' },
    sessionId: 's',
    deadline: 1893492000000,
  },
};

test('approving twice by double click or a retry sends one POST', async () => {
  let release!: () => void;
  const { posts } = stubFetch((path, body) =>
    path === '/api/v1/approvals/a1/decision'
      ? new Promise((resolve) => {
          const input = ApprovalDecision.parse(body);
          release = () =>
            resolve({
              operationId: input.operationId,
              operation: 'approval.decide',
              approvalId: 'a1',
              decision: input.decision,
              status: 'approved',
            });
        })
      : {},
  );
  const state = snapshot({
    workers: [{ id: 'w', name: 'Mac', online: true }],
    approvals: [approval],
  });
  const first = renderWorkspace(
    <ApprovalCard approval={state.approvals[0]!} />,
    workspaceValue(state),
  );
  const allow = screen.getByRole('button', { name: 'Run once' });
  fireEvent.click(allow);
  fireEvent.click(allow);
  first.unmount();
  renderWorkspace(<ApprovalCard approval={state.approvals[0]!} />, workspaceValue(state));
  fireEvent.click(screen.getByRole('button', { name: 'Run once' }));
  await act(async () => {
    release();
  });
  expect(posts().filter((c) => c.path === '/api/v1/approvals/a1/decision')).toHaveLength(1);
});

test('a settled card stays settled when a stale poll still says pending', async () => {
  stubFetch((_path, body) => ({
    operationId: ApprovalDecision.parse(body).operationId,
    operation: 'approval.decide',
    approvalId: 'a1',
    decision: 'allow',
    status: 'approved',
  }));
  const state = snapshot({
    workers: [{ id: 'w', name: 'Mac', online: true }],
    approvals: [approval],
  });
  const { rerenderWith, container } = renderWorkspace(
    <ApprovalCard approval={state.approvals[0]!} />,
    workspaceValue(state),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Run once' }));
  await waitFor(() => expect(container.textContent).toMatch(/You allowed/));
  rerenderWith(workspaceValue(state), <ApprovalCard approval={state.approvals[0]!} />);
  expect(container.textContent).toMatch(/You allowed/);
  expect(screen.queryByRole('button', { name: 'Run once' })).toBeNull();
  const fresh = snapshot({
    workers: [{ id: 'w', name: 'Mac', online: true }],
    approvals: [{ ...approval, status: 'approved', acknowledged: 1 }],
  });
  rerenderWith(workspaceValue(fresh), <ApprovalCard approval={fresh.approvals[0]!} />);
  expect(container.textContent).toMatch(/You allowed: Write the file/);
});

function composer(state = snapshot(), overrides = {}) {
  drafts.setContext('session-a');
  const value = workspaceValue(state, overrides);
  return { value, ...renderWorkspace(<Composer />, value) };
}

test.each(['unchanged', 'new words', 'edited back', 'new quote', 'spoken'] as const)(
  'Enter plus a click sends once, and a late completion respects a draft that is %s',
  async (change) => {
    let release!: () => void;
    const { posts } = stubFetch((path, body) =>
      isSend(path)
        ? new Promise((resolve) => {
            release = () => resolve(acceptedSend(path, body));
          })
        : {},
    );
    const files = composerFiles();
    files.session(`held-send-${change}`);
    const { value } = composer(snapshot({ attention: { context: `held-send-${change}` } }));
    const field = screen.getByLabelText(/Message Researcher/) as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: 'Hello there' } });
    let spoken: Promise<boolean> | undefined;
    if (change === 'spoken') {
      act(() => {
        spoken = composerBridge.send('Hello there');
      });
    } else fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(posts().filter((c) => isSend(c.path))).toHaveLength(1));
    if (change === 'new words') act(() => drafts.set(composerKey('here'), 'Hello there and more'));
    if (change === 'edited back') {
      fireEvent.change(field, { target: { value: 'Hello there and more' } });
      fireEvent.change(field, { target: { value: 'Hello there' } });
    }
    const quote = {
      target: { entryId: 'new-reply', messageIndex: 0 },
      role: 'assistant' as const,
      text: 'A different reply',
    };
    if (change === 'new quote') act(() => files.quote('here', quote));
    await act(async () => {
      release();
      if (spoken) expect(await spoken).toBe(true);
    });
    const body = posts().find((c) => isSend(c.path))!.body as Record<string, unknown>;
    expect(body).toMatchObject({
      operationId: expect.any(String),
      text: 'Hello there',
      attachmentIds: [],
    });
    await waitFor(() => expect(value.refresh).toHaveBeenCalledTimes(1));
    expect(field.value).toBe(
      change === 'unchanged' ? '' : change === 'new words' ? 'Hello there and more' : 'Hello there',
    );
    if (change === 'new quote') expect(files.draft('here').replyTo).toEqual(quote);
    expect(posts().filter((c) => isSend(c.path))).toHaveLength(1);
  },
);

test('Enter during IME composition and Shift+Enter never send', async () => {
  const { posts } = stubFetch();
  composer();
  const field = screen.getByLabelText(/Message Researcher/);
  fireEvent.change(field, { target: { value: 'にほんご' } });
  fireEvent.keyDown(field, { key: 'Enter', isComposing: true });
  fireEvent.keyDown(field, { key: 'Enter', keyCode: 229 });
  fireEvent.keyDown(field, { key: 'Enter', shiftKey: true });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(posts().filter((c) => isSend(c.path))).toHaveLength(0);
});

test('a draft stays with its own chat', () => {
  stubFetch();
  const state = snapshot({
    chats: [
      { id: 'here', botId: 'bot', title: 'a' },
      { id: 'there', botId: 'bot', title: 'b' },
    ],
  });
  const { rerenderWith } = composer(state, { chatId: 'here' });
  fireEvent.change(screen.getByLabelText(/Message Researcher/), {
    target: { value: 'Only for here' },
  });
  rerenderWith(workspaceValue(state, { chatId: 'there' }));
  expect((screen.getByLabelText(/Message Researcher/) as HTMLTextAreaElement).value).toBe('');
  rerenderWith(workspaceValue(state, { chatId: 'here' }));
  expect((screen.getByLabelText(/Message Researcher/) as HTMLTextAreaElement).value).toBe(
    'Only for here',
  );
});
