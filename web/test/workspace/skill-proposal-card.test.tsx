import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { SkillProposalCard } from '@/chat/cards/SkillProposalCard';
import { resetDecisions } from '@/decision-cards';
import { drafts } from '@/data/drafts';
import { renderWorkspace, snapshot, stubFetch, workspaceValue, v1 } from './harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetDecisions();
  drafts.delete('skill:p1');
});

const proposal = (over: Record<string, unknown> = {}) => ({
  id: 'p1',
  chatId: 'here',
  botId: 'bot',
  account: 'owner',
  decided: null,
  status: 'pending',
  name: 'Weekly review',
  description: 'Use for the weekly review.',
  body: 'List wins.',
  skillId: null,
  created: 1,
  files: [{ path: 'references/t.md', text: 'T' }],
  scope: { all: false, bots: { bot: true } },
  ...over,
});
const render = (p: ReturnType<typeof proposal>) => {
  const state = snapshot({ skillProposals: [p] });
  return renderWorkspace(
    <SkillProposalCard proposal={state.skillProposals[0]!} />,
    workspaceValue(state),
  );
};

test('a double click saves the skill once, sending only the fields you changed, including the bots it is for', async () => {
  const { calls } = stubFetch(
    v1(() => proposal({ status: 'approved', skillId: 'saved', decided: 2 })),
  );
  render(proposal());
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Friday review' } });
  fireEvent.click(screen.getByRole('button', { name: 'Choose bots' }));
  fireEvent.click(screen.getByRole('switch', { name: 'Every bot' }));
  fireEvent.click(screen.getByRole('button', { name: 'Remove references/t.md' }));
  const save = screen.getByRole('button', { name: 'Save skill' });
  fireEvent.click(save);
  fireEvent.click(save);
  const approvals = () => calls.filter((c) => c.path === '/api/v1/skill-drafts/p1/approve');
  await waitFor(() => expect(approvals()).toHaveLength(1));
  expect(approvals()[0]!.body).toEqual({
    chatId: 'here',
    edit: { name: 'Friday review', files: [], scope: { all: true, bots: {} } },
  });
});

test('a change shows the saved text beside the new text, and a lapsed draft is a closed record', () => {
  const change = render(
    proposal({
      body: 'List wins.\nName one risk.',
      updates: {
        version: 3,
        name: 'Weekly review',
        description: 'Use for the weekly review.',
        body: 'List wins.\nList blockers.',
        files: [{ path: 'references/t.md', text: 'Earlier' }],
      },
    }),
  );
  const diff = screen.getByRole('region', { name: 'What changes' });
  const line = (text: string) => within(diff).getByText(text).parentElement!.textContent;
  expect(line('List blockers.')).toContain('Removed: List blockers.');
  expect(line('Name one risk.')).toContain('Added: Name one risk.');
  expect(within(diff).getByRole('listitem').textContent).toBe('Changedreferences/t.md');
  change.unmount();
  render(proposal({ status: 'expired', decided: 2 }));
  expect(screen.getByText(/Skill draft lapsed/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Save skill' })).toBeNull();
});
