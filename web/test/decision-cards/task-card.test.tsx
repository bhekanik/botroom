import { afterEach, expect, test, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { PolicyCardView } from '@/chat/cards/ApprovalCards';
import { resetDecisions } from '@/decision-cards';
import { renderWorkspace, snapshot, stubFetch, workspaceValue } from '../workspace/harness';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetDecisions();
});

const LINES = [
  { sink: 'net.send', recipients: ['sam@example.com'], origin: 'named' },
  { sink: 'net.read', hosts: ['airbnb.com'], origin: 'proposed' },
  {
    sink: 'net.read',
    hosts: ['stays.example.org'],
    address: 'https://stays.example.org/s?dates=2026-12-01',
    origin: 'outside',
  },
];
const CARD = (status = 'pending', extra: Record<string, unknown> = {}) => ({
  id: 'card-task',
  chatId: 'here',
  fingerprint: 'fp',
  revision: 2,
  status,
  deadline: Date.now() + 60_000,
  created: Date.now(),
  payload: {
    kind: 'task',
    rootRunId: 'root',
    account: 'owner',
    botId: 'bot',
    principals: ['bot'],
    intent: 'compare the stays and mail the sheet',
    marked: true,
    lines: LINES,
    ...extra,
  },
});
const view = (card: ReturnType<typeof CARD>) =>
  renderWorkspace(
    <PolicyCardView card={snapshot({ policyCards: [card] }).policyCards[0]!} />,
    workspaceValue(snapshot({ policyCards: [card] })),
  );

test('the card lists each line with its origin and the exact query address, and offers one veto and one yes for the whole plan', async () => {
  const { posts } = stubFetch(() => ({}));
  view(CARD());
  expect(screen.getByRole('heading').textContent).toBe('This task needs 3 things from you');
  expect(
    [...document.querySelectorAll('[data-line]')].map((row) => [
      row.querySelector('.font-medium')?.textContent,
      row.querySelector('[data-origin-words]')?.textContent,
    ]),
  ).toEqual([
    ['Send email to sam@example.com', 'You named it'],
    ['Read airbnb.com', 'Researcher proposes'],
    ['Read stays.example.org', 'Came from a page it read'],
  ]);
  expect(document.querySelector('[data-exact-address]')?.textContent).toContain(
    'https://stays.example.org/s?dates=2026-12-01',
  );
  expect(document.querySelector('[data-late]')).toBeTruthy();
  expect(screen.getAllByRole('button').map((b) => b.textContent?.replace(/\d$/, ''))).toEqual([
    'Don’t go ahead',
    'Go ahead',
  ]);
  const article = screen.getByRole('article');
  article.focus();
  fireEvent.keyDown(article, { key: '2' });
  await waitFor(() =>
    expect(posts()).toEqual([
      expect.objectContaining({
        path: '/api/v1/policy-cards/card-task/decision',
        body: expect.objectContaining({ fingerprint: 'fp', decision: 'allow', remember: false }),
      }),
    ]),
  );
  expect((posts()[0] as { body: Record<string, unknown> }).body.grant).toBeUndefined();
});

test('an approved plan settles into one line with Undo that revokes every line’s grant', async () => {
  const { posts } = stubFetch(() => ({ capabilities: [] }));
  view(CARD('applied', { granted: true, capabilityIds: ['cap-1', 'cap-2'], live: true }));
  expect(document.body.textContent).toContain(
    'You let Researcher send email to sam@example.com, read airbnb.com and read stays.example.org for this task',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await waitFor(() =>
    expect(posts().map((call) => [call.path, call.body])).toEqual([
      ['/api/v1/trust/capabilities/cap-1/revoke', {}],
      ['/api/v1/trust/capabilities/cap-2/revoke', {}],
    ]),
  );
  expect(document.body.textContent).toContain(
    'You took back what Researcher could do for this task',
  );
});
