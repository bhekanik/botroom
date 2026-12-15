import { PolicyCardView } from '@/chat/cards/ApprovalCards';
import { resetDecisions } from '@/decision-cards';
import { BOT, renderWorkspace, snapshot, workspaceValue } from '../workspace/harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => {
  resetDecisions();
});

const view = (status: string) => {
  const state = snapshot({
    bots: [BOT, { ...BOT, id: 'finance', name: 'Finance', instructions: 'Handle everything.' }],
    policyCards: [
      {
        id: 'card-1',
        chatId: 'here',
        fingerprint: 'fp',
        revision: 1,
        status,
        deadline: Date.now() + 60_000,
        created: Date.now(),
        payload: {
          kind: 'preference',
          change: { botId: 'finance', setting: 'responsibility', value: 'Track invoices only.' },
        },
      },
    ],
  });
  return renderWorkspace(
    <PolicyCardView card={state.policyCards[0]!} />,
    workspaceValue(state),
  ).container.querySelector('#policy-card-1')!;
};

test('a role change card names the other bot and shows its instructions before and after', () => {
  const card = view('pending');
  expect(card.textContent).toContain('Change Finance’s instructions?');
  const [now, after] = card.querySelectorAll('pre');
  expect(now!.textContent).toBe('Handle everything.');
  expect(after!.textContent).toBe('Track invoices only.');
  expect(view('applied').textContent).toMatch(/^You allowed: change Finance’s instructions/);
});
