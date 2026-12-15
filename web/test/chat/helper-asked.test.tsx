import { fireEvent, render, screen } from '@testing-library/react';
import { HelperAskedRow } from '@/chat/HelperAskedRow';
import { helperAsked } from '@/chat/helper-asked';

const helper = {
  id: 'h1',
  status: 'completed',
  goal: 'Levy rebate forms',
  model: null,
  startedAt: 1_000,
  endedAt: 131_000,
  report: {
    summary: 'Form C1 is the claim.',
    findings: [
      { text: 'Listed on the portal.', citation: 'https://www.council.example.org/levy/forms/' },
      { text: 'Said earlier.', citation: 'entry:abc' },
      { text: 'Script.', citation: 'javascript:alert(1)' },
      { text: 'Key.', citation: 'constructor:x' },
    ],
    limitations: ['Needs a sign-in.'],
  },
};

test('a helper report links only web addresses, and opens them without a referrer or opener', () => {
  render(<HelperAskedRow row={{ kind: 'helper-asked', key: 'helper-h1', helper }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Asked a helper · 2m' }));
  const links = screen.getAllByRole('link');
  expect(links).toHaveLength(1);
  expect(links[0]!.getAttribute('href')).toBe('https://www.council.example.org/levy/forms/');
  expect(links[0]!.getAttribute('rel')).toBe('noopener noreferrer');
});

test('a helper names the model it runs on in one line', () => {
  render(
    <HelperAskedRow
      row={{
        kind: 'helper-asked',
        key: 'helper-h2',
        helper: { ...helper, id: 'h2', model: 'GPT-6 Luna', status: 'blocked' },
      }}
    />,
  );
  expect(
    screen.getByRole('button', { name: 'Asked a helper on GPT-6 Luna · 2m · needs you' }),
  ).toBeTruthy();
});

test('a stalled call that handed the job to a fresh helper shows its row', () => {
  const steps = [
    { name: 'journal_search', args: {}, output: 'notes' },
    {
      name: 'journal_search',
      args: {},
      output: JSON.stringify({ status: 'handed_over', helperRunId: 'h2' }),
    },
  ];
  const rows = helperAsked(
    { kind: 'steps', steps } as never,
    { helperRuns: [{ ...helper, id: 'h2', model: 'GPT-6.1 Sol' }] } as never,
  );
  expect(rows.map((row) => row.key)).toEqual(['helper-h2']);
});
