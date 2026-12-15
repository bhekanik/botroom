import { createElement } from 'react';
import { fireEvent, screen, within } from '@testing-library/react';
import { EntryRow } from '@/settings/AboutYouEntryRow';
import { useAction } from '@/forms';
import type { AboutYou, AboutYouEntry } from '../../../contracts/generated/api-types.generated.ts';
import { renderWorkspace, snapshot, workspaceValue } from '../workspace/harness';

const entry: AboutYouEntry = {
  id: 'accepted-helper-fact',
  text: 'Prefers a weekly planning checklist',
  category: 'preferences',
  sensitive: false,
  pinned: false,
  origin: 'helper',
  botId: 'bot',
  chatId: 'here',
  entryId: null,
  created: Date.UTC(2026, 10, 25),
  confirmed: Date.UTC(2026, 10, 25),
  revision: 1,
  removed: false,
  forgotten: false,
  quote: null,
  earlier: [],
};
const data: AboutYou = {
  enabled: true,
  name: 'BK',
  categories: ['preferences'],
  sensitiveCategories: [],
  limits: { text: 500, quote: 500, entries: 100 },
  entries: [entry],
};

function AcceptedHelperEntry() {
  return createElement(EntryRow, {
    entry,
    data,
    options: [{ value: 'preferences', label: 'Likes and dislikes' }],
    action: useAction(),
    reload: async () => {},
    onForgotten: () => {},
  });
}

describe('where a line in About you came from', () => {
  it('says a helper noticed a line that a helper proposed, and never quotes the person', () => {
    renderWorkspace(createElement(AcceptedHelperEntry), workspaceValue(snapshot()));
    const row = screen.getByRole('group', { name: entry.text });
    expect(within(row).getByRole('button', { name: /helper noticed.*you said yes/i })).toBeTruthy();
    const why = within(row).getByRole('button', { name: 'Why does it think that?' });
    fireEvent.click(why);
    expect(why.getAttribute('aria-expanded')).toBe('true');
    const explanation = document.getElementById(why.getAttribute('aria-controls')!)!;
    expect(explanation.textContent).toMatch(/Researcher asked a helper/);
    expect(explanation.textContent).toMatch(/helper noticed this/);
    expect(explanation.textContent).toMatch(/you said it was right/i);
    expect(explanation.textContent).not.toMatch(/You told|You said:|your words|[“”]/);
  });
});
