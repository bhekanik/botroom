import { fireEvent, screen } from '@testing-library/react';
import { ProvenanceChip } from '@/decision-cards/approvals/ProvenanceChip';
import { renderWorkspace, snapshot, workspaceValue } from '../../workspace/harness';

afterEach(() => {
  vi.restoreAllMocks();
});

test('the sheet of sources labels each one Private unless it is declared public', async () => {
  const sources = [
    { kind: 'calendar', id: 'cal-1', name: 'Calendar', at: 1_800_000_000_000 },
    { kind: 'web', id: 'web-1', name: 'Web', at: 1_800_000_000_003, confidentiality: 'public' },
  ];
  renderWorkspace(<ProvenanceChip sources={sources} />, workspaceValue(snapshot()));
  fireEvent.click(screen.getByRole('button', { name: /^Read: / }));
  const sheet = await screen.findByRole('dialog', { name: 'What this reply read' });
  const rows = [...sheet.querySelectorAll('[data-source]')];
  expect(rows[0]!.textContent).toMatch(/^CalendarCalendar · Private · /);
  expect(rows[1]!.textContent).toMatch(/^WebWeb · Public · /);
});
