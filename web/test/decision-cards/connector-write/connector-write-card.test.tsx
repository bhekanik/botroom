import { afterEach, expect, test, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { PolicyCardView } from '@/chat/cards/ApprovalCards';
import { resetDecisions } from '@/decision-cards';
import { connectorWrite } from '@/decision-cards/connector-write/data';
import { renderWorkspace, snapshot, stubFetch, workspaceValue } from '../../workspace/harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => {
  vi.unstubAllGlobals();
  resetDecisions();
});

const PREVIEW = {
  summary: 'Create the spreadsheet “Budget” with a header and 1 row',
  done: 'Created the spreadsheet “Budget” with a header and 1 row',
  route: 'Google (owner@example.com) via gog on MacBook MacBook',
  changes: [{ cell: 'header · A', before: '', after: 'Groceries' }],
  more: 0,
};
const CARD = (preview: unknown = PREVIEW) => ({
  id: 'card-w',
  chatId: 'here',
  fingerprint: 'fp',
  revision: 4,
  status: 'pending',
  deadline: Date.now() + 60_000,
  created: Date.now(),
  payload: {
    kind: 'job',
    jobId: 'job-w',
    effect: { action: 'connector_write', resource: 'sheet_create' },
    principals: ['bot'],
    input: {
      kind: 'connector',
      workerId: 'w1',
      cli: 'gog',
      operation: 'sheet_create',
      account: 'owner@example.com',
      params: { title: 'Budget', values: [['Groceries'], [500]], highlight: [] },
      preview,
    },
  },
});
test('a payload with wrong types, prototype keys or a shell input never parses as a write card', async () => {
  const parsed = snapshot({
    policyCards: [
      CARD(null),
      {
        ...CARD(),
        id: 'c2',
        payload: JSON.parse(
          '{"kind":"job","__proto__":{"input":{"kind":"connector","preview":{"summary":"x"}}}}',
        ),
      },
      {
        ...CARD(),
        id: 'c3',
        payload: { ...CARD().payload, input: { ...CARD().payload.input, kind: 'shell' } },
      },
    ],
  }).policyCards;
  expect(parsed.map(connectorWrite)).toEqual([null, null, null]);
  const { posts } = stubFetch();
  for (const card of parsed) {
    const refused = renderWorkspace(<PolicyCardView card={card} />, workspaceValue(snapshot()));
    expect(screen.queryByRole('heading', { name: PREVIEW.summary })).toBeNull();
    refused.unmount();
  }
  const valid = snapshot({ policyCards: [CARD()] });
  renderWorkspace(<PolicyCardView card={valid.policyCards[0]!} />, workspaceValue(valid));
  expect(screen.getByRole('heading', { name: PREVIEW.summary })).toBeTruthy();
  expect(screen.getByText('Groceries')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /^Run once/ }));
  await waitFor(() =>
    expect(posts()).toEqual([
      expect.objectContaining({
        path: '/api/v1/policy-cards/card-w/decision',
        body: {
          fingerprint: 'fp',
          decision: 'allow',
          remember: false,
          dwellMs: expect.any(Number),
        },
      }),
    ]),
  );
});
