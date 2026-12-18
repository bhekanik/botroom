import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { createAppRouter } from '@/app/router';
import { ToastProvider } from '@/components/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { resetDecisions } from '@/decision-cards';
import { workFeedback } from '@/transcript';
import { botWaitingSections } from '@/panel/requests/waiting-rows';
import { snapshot, stubFetch } from '../workspace/harness';
import { loadConversation } from '@/chat';
import type { WorkspaceState } from '@/data';

beforeAll(() => loadConversation());

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
class FixtureEventSource {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    queueMicrotask(() => this.onopen?.());
  }
  addEventListener() {}
  close() {}
}
beforeEach(() => {
  vi.stubGlobal('EventSource', FixtureEventSource);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetDecisions();
  window.history.pushState({}, '', '/');
});
if (!Element.prototype.scrollTo) Element.prototype.scrollTo = () => {};

const NOW = Date.parse('2026-12-15T12:00:00Z');

const rule = (id: string, text: string, status: 'pending' | 'active' | 'rejected' = 'pending') => ({
  id,
  text,
  kind: 'do_not' as const,
  quote: null,
  status,
  created: NOW - 60_000,
  decided: status === 'pending' ? null : NOW - 10_000,
  message: null,
});

function feedbackInput(over: Record<string, unknown> = {}) {
  const data = snapshot({
    bots: [
      { id: 'bot', name: 'DevBot', model: 'm', provider: 'openai', instructions: '' },
      { id: 'other-bot', name: 'OtherBot', model: 'm', provider: 'openai', instructions: '' },
    ],
    chats: [
      { id: 'here', botId: 'bot', title: 'DevBot', kind: 'desk', busy: false },
      { id: 'other-chat', botId: 'bot', title: 'Release', kind: 'desk', busy: false },
      { id: 'foreign-chat', botId: 'other-bot', title: 'OtherBot', kind: 'desk', busy: false },
    ],
    ...over,
  }) as unknown as WorkspaceState;
  return {
    state: data,
    chat: data.chats.find((c) => c.id === 'here'),
    chatId: 'here',
    streaming: false,
    streamPhase: 'idle' as const,
    thinking: false,
    toolName: null,
    toolLabel: null,
    thinkingHint: null,
    sendPending: false,
    now: NOW,
  };
}

async function open(path: string) {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  window.history.pushState({}, '', path);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createAppRouter(client);
  await act(async () => {
    await router.load();
  });
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return router;
}

test('workFeedback names pending rule, suppresses answered/expired items, and keeps active work visible', () => {
  const devRule =
    'Do not call computer_run or gh CLI during scheduled runs of GitHub PR watch (acme/mail-cli, acme/music-cli).';
  const idle = workFeedback(
    feedbackInput({
      constraintProposals: [rule('c1', devRule)],
      settingCards: [
        {
          id: 's1',
          chatId: 'here',
          status: 'answered',
          payload: { setting: 'change', change: { kind: 'connection', title: 'Connect GitHub' } },
        },
      ],
      policyCards: [
        {
          id: 'p1',
          chatId: 'here',
          status: 'pending',
          deadline: NOW - 5_000,
          fingerprint: 'fp1',
          revision: 1,
          payload: { kind: 'tool', tool: 'github_create_issue' },
        },
      ],
      attention: {
        context: 'ctx',
        chats: [],
        received: [],
        unread: [],
        items: [
          {
            chatId: 'here',
            kind: 'input',
            target: 'constraint-c1',
            body: devRule,
            priority: 'passive',
            at: NOW - 30_000,
          },
          { chatId: 'here', kind: 'input', target: 'setting-s1', at: NOW - 40_000 },
          { chatId: 'here', kind: 'input', target: 'policy-p1', at: NOW - 50_000 },
          {
            chatId: 'foreign-chat',
            kind: 'input',
            target: 'constraint-foreign',
            body: 'Secret rule for another bot',
            priority: 'passive',
            at: NOW - 10_000,
          },
        ],
      },
    }),
  );
  expect(idle.label).toContain('Proposed rule: “Do not call computer_run or gh CLI');
  expect(idle.pending).toEqual({
    target: 'constraint-c1',
    chatId: 'here',
    count: 1,
    actionLabel: 'Review rule',
    passive: true,
  });

  const running = workFeedback({
    ...feedbackInput({
      bots: [
        {
          id: 'bot',
          name: 'DevBot',
          model: 'm',
          provider: 'openai',
          instructions: '',
          activity: {
            state: 'working',
            chatId: 'here',
            label: 'Checking GitHub workflow runs',
            since: new Date(NOW).toISOString(),
            needsYou: 1,
          },
        },
      ],
      chats: [
        { id: 'here', botId: 'bot', title: 'DevBot', kind: 'desk', busy: true, runStarted: NOW },
      ],
      constraintProposals: [rule('c1', devRule)],
    }),
  });
  expect(running.active).toBe(true);
  expect(running.label).toBe('Checking GitHub workflow runs');
  expect(running.pending).toBeUndefined();
});

test('workFeedback handles missing card, other conversation, concurrent resolution, and zero cross-bot leakage', () => {
  const missingCard = workFeedback(
    feedbackInput({
      constraintProposals: [],
      attention: {
        context: 'ctx',
        chats: [],
        received: [],
        unread: [],
        items: [
          {
            chatId: 'here',
            kind: 'input',
            target: 'constraint-r1',
            body: 'Never edit family events automatically.',
            priority: 'passive',
            at: NOW - 20_000,
          },
          {
            chatId: 'here',
            kind: 'input',
            target: 'constraint-r2',
            body: 'Respect quiet hours before reminders.',
            priority: 'passive',
            at: NOW - 10_000,
          },
        ],
      },
    }),
  );
  expect(missingCard.label).toBe('Proposed rule: “Never edit family events automatically.”');
  expect(missingCard.pending).toMatchObject({
    target: 'constraint-r1',
    chatId: 'here',
    count: 2,
    actionLabel: 'Review rule',
  });

  const otherConversation = workFeedback(
    feedbackInput({
      attention: {
        context: 'ctx',
        chats: [],
        received: [],
        unread: [],
        items: [
          {
            chatId: 'other-chat',
            kind: 'input',
            target: 'constraint-r9',
            body: 'Pause deploy checks on weekends.',
            priority: 'passive',
            at: NOW - 15_000,
          },
        ],
      },
    }),
  );
  expect(otherConversation.label).toBe(
    'Other conversation · Proposed rule: “Pause deploy checks on weekends.”',
  );
  expect(otherConversation.pending).toMatchObject({
    target: 'constraint-r9',
    chatId: 'other-chat',
    actionLabel: 'Open request',
  });

  const concurrentlyResolved = workFeedback(
    feedbackInput({
      constraintProposals: [rule('r1', 'Already kept', 'active')],
      attention: {
        context: 'ctx',
        chats: [],
        received: [],
        unread: [],
        items: [
          {
            chatId: 'here',
            kind: 'input',
            target: 'constraint-r1',
            body: 'Already kept',
            priority: 'passive',
            at: NOW - 10_000,
          },
        ],
      },
    }),
  );
  expect(concurrentlyResolved.label).toBe('');
  expect(concurrentlyResolved.pending).toBeUndefined();

  const foreignOnly = workFeedback(
    feedbackInput({
      attention: {
        context: 'ctx',
        chats: [],
        received: [],
        unread: [],
        items: [
          {
            chatId: 'foreign-chat',
            kind: 'input',
            target: 'constraint-other',
            body: 'Private rule for OtherBot',
            priority: 'passive',
            at: NOW - 10_000,
          },
        ],
      },
    }),
  );
  expect(foreignOnly.label).toBe('');
  expect(foreignOnly.pending).toBeUndefined();

  const sections = botWaitingSections(
    feedbackInput({
      attention: {
        context: 'ctx',
        chats: [],
        received: [],
        unread: [],
        items: [
          {
            chatId: 'here',
            kind: 'input',
            target: 'constraint-r1',
            body: 'Never edit family events automatically.',
            priority: 'passive',
            at: NOW - 20_000,
          },
          {
            chatId: 'foreign-chat',
            kind: 'input',
            target: 'constraint-foreign',
            body: 'Private rule for OtherBot',
            priority: 'passive',
            at: NOW - 10_000,
          },
        ],
      },
    }).state,
    'bot',
  );
  expect(sections).toHaveLength(1);
  expect(sections[0]?.rows).toHaveLength(1);
  expect(sections[0]?.rows[0]?.title).toBe(
    'Proposed rule: “Never edit family events automatically.”',
  );
});

test('ButlerBot-like two pending rules render non-truncated footer actions and open inline card or Requests fallback', async () => {
  const firstRule = 'Never reschedule family calendar blocks without asking.';
  const secondRule = 'Check quiet hours before sending reminders.';
  stubFetch((path) =>
    path.startsWith('/api/v1/workspace')
      ? snapshot({
          bots: [
            { id: 'bot', name: 'ButlerBot', model: 'm', provider: 'openai', instructions: '' },
          ],
          chats: [{ id: 'here', botId: 'bot', title: 'ButlerBot', kind: 'desk', busy: false }],
          constraintProposals: [rule('b1', firstRule), rule('b2', secondRule)],
          attention: {
            context: 'ctx',
            chats: [],
            received: [],
            unread: [],
            items: [
              {
                chatId: 'here',
                kind: 'input',
                target: 'constraint-b1',
                body: firstRule,
                priority: 'passive',
                at: NOW - 20_000,
              },
              {
                chatId: 'here',
                kind: 'input',
                target: 'constraint-b2',
                body: secondRule,
                priority: 'passive',
                at: NOW - 10_000,
              },
            ],
          },
        })
      : {},
  );
  const router = await open('/b/bot/c/here');
  expect(
    await screen.findByText(`Proposed rule: “${firstRule}”`, undefined, { timeout: 8000 }),
  ).toBeTruthy();
  const reviewButton = screen.getByRole('button', { name: 'Review rule' });
  const waitingButton = screen.getByRole('button', { name: '2 waiting' });
  expect(reviewButton).toBeTruthy();
  expect(waitingButton).toBeTruthy();
  fireEvent.click(reviewButton);
  expect(await screen.findByRole('button', { name: 'Keep rule' }, { timeout: 8000 })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Drop' })).toBeTruthy();

  fireEvent.click(waitingButton);
  await waitFor(() => expect(router.state.location.search).toMatchObject({ panel: 'work' }));
}, 15_000);

test('missing transcript card falls back deterministically to the bot Work/Requests panel instead of dead-ending', async () => {
  const ruleText = 'Check quiet hours before sending reminders.';
  stubFetch((path) =>
    path.startsWith('/api/v1/workspace')
      ? snapshot({
          bots: [
            { id: 'bot', name: 'ButlerBot', model: 'm', provider: 'openai', instructions: '' },
          ],
          chats: [{ id: 'here', botId: 'bot', title: 'ButlerBot', kind: 'desk', busy: false }],
          constraintProposals: [],
          attention: {
            context: 'ctx',
            chats: [],
            received: [],
            unread: [],
            items: [
              {
                chatId: 'here',
                kind: 'input',
                target: 'constraint-missing',
                body: ruleText,
                priority: 'passive',
                at: NOW - 20_000,
              },
            ],
          },
        })
      : {},
  );
  const router = await open('/b/bot/c/here');
  expect(
    await screen.findByText(`Proposed rule: “${ruleText}”`, undefined, { timeout: 8000 }),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Review rule' }));
  await waitFor(() => expect(router.state.location.search).toMatchObject({ panel: 'work' }));
}, 15_000);

test('conversation question summary prefers the question sentence, trims on word boundaries, and offers Dismiss', async () => {
  const longQuestion =
    'The first attempt and retry both failed without a report, so I cannot verify any UI fix. Would you like me to open the repository directly instead? If yes, tell me which machine to use.';
  const feedback = workFeedback(
    feedbackInput({
      userRequests: {
        requests: [
          {
            id: 'conversation-req-1',
            kind: 'conversation',
            title: longQuestion,
            status: 'pending',
          },
        ],
      },
    }),
  );
  expect(feedback.label).toBe(
    'Needs you: Would you like me to open the repository directly instead?',
  );
  expect(feedback.pending?.target).toBe('conversation-req-1');

  const calls: string[] = [];
  let dismissed = false;
  stubFetch((path) => {
    calls.push(path);
    if (path.endsWith('/conversation-requests/conversation-req-1/dismiss')) {
      dismissed = true;
      return { id: 'req-1', status: 'withdrawn', dismissed: true };
    }
    if (path.startsWith('/api/v1/workspace')) {
      return snapshot({
        bots: [{ id: 'bot', name: 'PA', model: 'm', provider: 'openai', instructions: '' }],
        chats: [{ id: 'here', botId: 'bot', title: 'PA', kind: 'desk', busy: false }],
        userRequests: {
          requests: dismissed
            ? []
            : [
                {
                  id: 'conversation-req-1',
                  kind: 'conversation',
                  title: longQuestion,
                  status: 'pending',
                },
              ],
        },
      });
    }
    return {};
  });

  await open('/b/bot/c/here');
  const dismissButton = await screen.findByRole(
    'button',
    { name: 'Dismiss question' },
    { timeout: 8000 },
  );
  fireEvent.click(dismissButton);
  await waitFor(() =>
    expect(
      calls.some((path) => path.endsWith('/conversation-requests/conversation-req-1/dismiss')),
    ).toBe(true),
  );
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: 'Dismiss question' })).toBeNull(),
  );
}, 15_000);
