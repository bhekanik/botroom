import { act, fireEvent, screen } from '@testing-library/react';
import { renderWorkspace, stubFetch, workspaceValue, BOT } from '../workspace/harness';
import { ClosingNotice } from '@/groups/ClosingNotice';
import { parseState } from '@/data/schema';

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const state = parseState({
  bots: [{ ...BOT, id: 'chef', name: 'Chef' }],
  groups: [
    {
      id: 'g1',
      name: 'Weekend',
      owner: 'Bhekani',
      mine: true,
      persistent: false,
      archived: false,
      created: 1,
      lastActivity: 1,
      revision: 1,
      people: [{ key: 'owner', name: 'Bhekani', you: true }],
      bots: ['chef'],
      preview: '',
      unread: 0,
    },
  ],
});
const DAY = 86_400_000;

test.each([
  [
    { archived: true },
    'This group was tidied. What mattered is in its bots’ memory.',
    'Restore',
    '/api/v1/groups/g1/restore',
  ],
  [{ closeError: 'Could not tidy this group.' }, 'Could not tidy this group.', 'Keep it', null],
  [
    { closing: { reason: 'resolved', at: 3 * DAY } },
    'Chef’s work here looks done. This group will be tidied in 3 days.',
    'Keep it',
    null,
  ],
  [
    { closing: { reason: 'quiet', at: DAY } },
    'This group has been quiet. It will be tidied tomorrow.',
    'Keep it',
    null,
  ],
])(
  'the closing notice for %o says what happens and acts on it',
  async (change, words, label, to) => {
    vi.useFakeTimers({ toFake: ['Date'], now: 0 });
    const { posts } = stubFetch();
    renderWorkspace(
      <ClosingNotice group={{ ...state.groups[0]!, ...change } as (typeof state.groups)[number]} />,
      workspaceValue(state),
    );
    expect(screen.getByRole('status').textContent).toContain(words);
    expect(!!screen.queryByRole('button', { name: 'Dismiss until tomorrow' })).toBe(
      label === 'Keep it',
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: label }));
    });
    expect(posts()[0]!.path).toBe(to ?? '/api/v1/groups/g1/settings');
  },
);
