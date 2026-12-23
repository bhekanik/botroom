import { NEEDS_KINDS } from '../../../contracts/display/waiting-words.ts';
import { needsPlace, unresolvedNeeds } from '@/chat/needs-place';
import { snapshot } from '../workspace/harness';

const OPEN: Readonly<Record<string, { target: string; state: Record<string, unknown> }>> = {
  approval: {
    target: 'approval-a1',
    state: { approvals: [{ id: 'a1', jobId: 'j1', status: 'pending', created: 1, payload: {} }] },
  },
  policy: {
    target: 'policy-p1',
    state: {
      policyCards: [
        { id: 'p1', chatId: 'here', status: 'pending', created: 1, fingerprint: 'f', payload: {} },
      ],
    },
  },
  intent: {
    target: 'intent-q1',
    state: { intentQuestions: [{ id: 'q1', chatId: 'here', status: 'pending', created: 1 }] },
  },
  setting: {
    target: 'setting-s1',
    state: { settingCards: [{ id: 's1', chatId: 'here', status: 'pending', created: 1 }] },
  },
  credential: {
    target: 'credential-c1',
    state: { credentialRequests: [{ id: 'c1', chatId: 'here', status: 'pending', created: 1 }] },
  },
  skill: {
    target: 'skill-k1',
    state: {
      skillProposals: [
        {
          id: 'k1',
          chatId: 'here',
          botId: 'bot',
          account: 'owner',
          decided: null,
          skillId: null,
          status: 'pending',
          name: 'n',
          description: 'd',
          body: 'b',
          created: 1,
          files: [],
          scope: { all: true, bots: {} },
        },
      ],
    },
  },
  constraint: {
    target: 'constraint-r1',
    state: {
      constraintProposals: [
        { id: 'r1', text: 'Don’t read mine.', kind: 'do_not', status: 'pending', created: 1 },
      ],
    },
  },
  schedule: {
    target: 'schedule-change-x1',
    state: {
      scheduleChanges: [
        { id: 'x1', chatId: 'here', botId: 'bot', status: 'pending', created: 1, changes: [] },
      ],
    },
  },
  setup: {
    target: 'setup-bot',
    state: { onboarding: { botId: 'bot', status: 'paused', step: 'name' } },
  },
  reconnect: { target: 'reconnect-r9', state: {} },
  chatgpt: { target: 'chatgpt-s1', state: {} },
};

test('every kind of Needs you item has a place the person can act on', () => {
  expect(unresolvedNeeds()).toEqual([]);
  for (const kind of NEEDS_KINDS) {
    const open = OPEN[kind];
    expect(open, `${kind} needs an open example here`).toBeTruthy();
    expect(needsPlace(open!.target, snapshot(open!.state)), kind).not.toBeNull();
  }
});

test('a reconnect request opens App connections and a ChatGPT one opens Models; a rule opens its card in the conversation', () => {
  expect(needsPlace('reconnect-r9', snapshot())).toEqual({ settings: 'app-connections' });
  expect(needsPlace('chatgpt-s1', snapshot())).toEqual({ settings: 'models' });
  expect(needsPlace('constraint-r1', snapshot(OPEN.constraint!.state))).toEqual({
    card: 'constraint-r1',
  });
  expect(needsPlace('constraint-r1', snapshot()), 'not in this snapshot').toBeNull();
});
