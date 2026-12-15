import type {
  ApprovalDecisionInput,
  ApprovalRecheckInput,
} from '../../../contracts/schemas/decisions.ts';
import { fireEvent, screen, waitFor, act } from '@testing-library/react';
import { onTestFinished } from 'vitest';
import { ApprovalCard } from '@/chat/cards/ApprovalCards';
import { resetDecisions } from '@/decision-cards';
import { buildTranscript } from '@/transcript/transcript';
import { rowsForView } from '@/chat/view-rows';
import { renderWorkspace, snapshot, workspaceValue } from './harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => {
  vi.unstubAllGlobals();
  resetDecisions();
});

function fixture() {
  return snapshot({
    approvals: [
      {
        id: 'held',
        jobId: 'job',
        workerId: 'mac',
        fingerprint: 'exact',
        status: 'pending',
        updated: 10,
        checkError: 'native_check_failed',
        created: 1,
        payload: {
          jobId: 'job',
          generation: 1,
          nativeRequestId: 'native',
          engine: 'codex',
          kind: 'command',
          workspaceId: '~',
          sessionId: 'thread',
          deadline: Date.now() + 60_000,
          details: { command: 'ls -la', reason: 'List the folder' },
        },
      },
    ],
    workers: [{ id: 'mac', name: 'Mac', online: true }],
    jobs: [{ id: 'job', chatId: 'here', status: 'waiting_approval', input: {} }],
  });
}

function response(state: ReturnType<typeof fixture>, operationId: string, status = 'checked') {
  const approval = state.approvals[0]!;
  const checkError = status === 'held' ? 'native_check_failed' : null;
  return {
    data: {
      operationId,
      operation: 'approval.recheck',
      approvalId: approval.id,
      status,
      approval: {
        ...approval,
        generation: '1',
        decision: null,
        updated: 11,
        checkError,
        review: {
          decision: 'allow',
          command: 'ls -la',
          flagged: [],
          reason: 'Checked',
          level: 'full',
          ruleId: null,
          context: 'checked-exact-context',
          computer: { boundary: 'native' },
        },
      },
    },
    meta: {},
  };
}

test('a held card stays visible and Try again checks only until a fresh explicit owner decision', async () => {
  const state = fixture();
  const posts: { path: string; body: ApprovalDecisionInput | ApprovalRecheckInput }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      posts.push({ path, body });
      return new Response(
        JSON.stringify(
          path.endsWith('/recheck')
            ? response(state, body.operationId)
            : {
                data: {
                  operationId: body.operationId,
                  operation: 'approval.decide',
                  approvalId: 'held',
                  decision: 'allow',
                  status: 'approved',
                },
              },
        ),
      );
    }),
  );
  const view = renderWorkspace(
    <ApprovalCard approval={state.approvals[0]!} />,
    workspaceValue(state),
  );
  expect(posts).toHaveLength(0);
  expect(screen.getByText("Not run. Botroom couldn't check this action.")).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Run once' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Don’t run' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Cancel task' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Show exact action' }));
  expect(screen.getByText(/"command": "ls -la"/)).toBeTruthy();
  expect(
    buildTranscript(state, 'here', 'bot', null).some(
      (r) => r.kind === 'card' && r.card.kind === 'approval' && r.card.id === 'held',
    ),
  ).toBe(true);
  expect(
    rowsForView(buildTranscript(state, 'here', 'bot', null), state, 'default', {
      chatId: 'here',
      resumedSetup: false,
    }).some((r) => r.kind === 'card' && r.card.kind === 'approval' && r.card.id === 'held'),
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(posts).toHaveLength(1));
  expect(posts[0]).toMatchObject({
    path: '/api/v1/approvals/held/recheck',
    body: { fingerprint: 'exact', expectedRevision: 10 },
  });
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Try again' }).hasAttribute('disabled')).toBe(false),
  );
  expect(screen.queryByRole('button', { name: 'Run once' })).toBeNull();
  const current = snapshot({ ...state, approvals: [response(state, 'unused').data.approval] });
  view.rerenderWith(workspaceValue(current), <ApprovalCard approval={current.approvals[0]!} />);
  expect(posts).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Run once' }));
  await waitFor(() => expect(posts).toHaveLength(2));
  expect(posts[1]).toMatchObject({
    path: '/api/v1/approvals/held/decision',
    body: { decision: 'allow', expectedRevision: 11 },
  });
});

for (const status of ['held', 'malformed']) {
  test(`a ${status} retry response does not settle and keeps the same operation identity`, async () => {
    const state = fixture(),
      operations: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_path: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body));
        operations.push(body.operationId);
        return new Response(
          JSON.stringify(status === 'malformed' ? {} : response(state, body.operationId, status)),
        );
      }),
    );
    renderWorkspace(<ApprovalCard approval={state.approvals[0]!} />, workspaceValue(state));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByRole('alert');
    expect(screen.queryByRole('button', { name: 'Run once' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(operations).toHaveLength(2));
    expect(new Set(operations).size).toBe(1);
  });
}

function heldCheck(state: ReturnType<typeof fixture>) {
  let resolve!: (value: Response) => void;
  let operationId = '';
  vi.stubGlobal(
    'fetch',
    vi.fn((_path: string, init: RequestInit) => {
      operationId = JSON.parse(String(init.body)).operationId;
      return new Promise<Response>((r) => {
        resolve = r;
      });
    }),
  );
  const view = renderWorkspace(
    <ApprovalCard approval={state.approvals[0]!} />,
    workspaceValue(state),
  );
  const action = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
  fireEvent.click(action('Try again'));
  expect(action('Try again').disabled).toBe(true);
  return {
    action,
    show: (approval: Record<string, unknown>) => {
      const next = snapshot({ ...state, approvals: [{ ...state.approvals[0]!, ...approval }] });
      view.rerenderWith(workspaceValue(next), <ApprovalCard approval={next.approvals[0]!} />);
    },
    release: () =>
      act(async () => {
        resolve(new Response(JSON.stringify(response(state, operationId))));
      }),
  };
}

test('a late check response cannot change a live replacement card', async () => {
  const held = heldCheck(fixture());
  held.show({ fingerprint: 'replacement', updated: 12 });
  expect(held.action('Try again').disabled).toBe(false);
  await held.release();
  expect(screen.queryByRole('button', { name: 'Run once' })).toBeNull();
  expect(screen.queryByText(/You allowed/)).toBeNull();
  expect(held.action('Try again').disabled).toBe(false);
  expect(held.action('Cancel task')).toBeTruthy();
});

test('a late check response cannot revive a card that expired while it was checked', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const state = fixture();
  const held = heldCheck(state);
  act(() => {
    vi.advanceTimersByTime(60_001);
  });
  await held.release();
  expect(screen.getByText(/This action expired/)).toBeTruthy();
  expect(held.action('Try again').disabled).toBe(true);
  expect(screen.queryByRole('button', { name: 'Run once' })).toBeNull();
  held.show(response(state, 'unused').data.approval);
  expect(held.action('Run once').disabled).toBe(true);
  expect(held.action('Cancel task').disabled).toBe(false);
});

test('an unknown owner decision response never creates an allowed record', async () => {
  const state = fixture();
  const current = snapshot({ ...state, approvals: [response(state, 'unused').data.approval] });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_path: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      return new Response(
        JSON.stringify({
          data: {
            operationId: body.operationId,
            operation: 'approval.decide',
            approvalId: 'held',
            decision: 'allow',
            status: 'unknown',
          },
        }),
      );
    }),
  );
  renderWorkspace(<ApprovalCard approval={current.approvals[0]!} />, workspaceValue(current));
  fireEvent.click(screen.getByRole('button', { name: 'Run once' }));
  await screen.findByRole('alert');
  expect(screen.getByRole('button', { name: 'Run once' })).toBeTruthy();
  expect(screen.queryByText(/You allowed/)).toBeNull();
});

test('an old possibly sent decision stays held without claiming nonexecution', async () => {
  const state = fixture();
  const legacy = snapshot({
    ...state,
    approvals: [{ ...state.approvals[0]!, checkError: 'native_check_required', released: 1 }],
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_path: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      return new Response(JSON.stringify(response(legacy, body.operationId, 'held')));
    }),
  );
  renderWorkspace(<ApprovalCard approval={legacy.approvals[0]!} />, workspaceValue(legacy));
  expect(
    screen.getByText(
      'Botroom needs to check this action again. An earlier decision may have reached the computer.',
    ),
  ).toBeTruthy();
  expect(screen.queryByText("Not run. Botroom couldn't check this action.")).toBeNull();
  expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Run once' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect((await screen.findByRole('alert')).textContent).not.toContain('Not run.');
});
