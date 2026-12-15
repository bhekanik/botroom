import { PolicyCardView } from '@/chat/cards/ApprovalCards';
import { resetDecisions } from '@/decision-cards';
import { renderWorkspace, snapshot, workspaceValue } from '../workspace/harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => {
  resetDecisions();
});

const FILL = (status: string, deadline: number) => ({
  id: 'card-1',
  chatId: 'here',
  fingerprint: 'fp',
  revision: 1,
  status,
  deadline,
  created: Date.now(),
  payload: {
    kind: 'secret_fill',
    cloudJobId: 'job-1',
    botId: 'bot',
    account: 'owner',
    credential: 'github_bot',
    label: 'GitHub bot password',
    host: 'github.com',
    target: 'css=#password',
  },
});
const view = (card: unknown) => {
  const s = snapshot({ policyCards: [card] });
  return renderWorkspace(<PolicyCardView card={s.policyCards[0]!} />, workspaceValue(s));
};
const recordText = (rendered: { container: HTMLElement }) =>
  rendered.container.querySelector('#policy-card-1')!.textContent;

test('an allowed fill the bot never resent before its request ended reads as timed out, not allowed', () => {
  expect(recordText(view(FILL('approved', Date.now() - 1)))).toMatch(/^Timed out, not run · /);
  expect(recordText(view(FILL('applied', Date.now() - 1)))).toMatch(/^You allowed: /);
});
