import { describe, expect, it } from 'vitest';
import { standingChoices, standingList, standingOf, standingSentence } from '@/data';
import { standingEntry } from '@/settings/safety-audit-data';

describe('standing words', () => {
  it('offers each source only the actions it can run', () => {
    expect(standingChoices('calendar_read')).toEqual(['calendar_hold']);
    expect(standingChoices('ms_todo')).toEqual([]);
    expect(standingChoices('gmail_search')).toEqual([
      'mail_archive',
      'mail_mark_read',
      'mail_label',
      'calendar_hold',
    ]);
  });

  it('keeps only known tool names from a spec', () => {
    expect(standingOf({ standing: ['mail_archive', 'mail_send', 'constructor', 7] })).toEqual([
      'mail_archive',
    ]);
    expect(standingOf({})).toEqual([]);
    expect(standingOf({ standing: 'mail_archive' })).toEqual([]);
  });

  it('writes the card sentence and says nothing for an empty list', () => {
    expect(standingList(['mail_archive', 'mail_mark_read'])).toBe(
      'archive the mail, mark the mail read',
    );
    expect(standingSentence(['mail_archive'])).toBe(
      'It will also do these on its own: archive the mail. Each is recorded and you can undo it. It will ask before anything else.',
    );
    expect(standingSentence([])).toBeNull();
  });
});

describe('standing audit entries', () => {
  const row = {
    id: 'sa1',
    watchId: 'w1',
    botId: 'b1',
    tool: 'mail_archive',
    words: 'Archived a mail from Ana',
    undoable: true,
    undoneAt: null,
    created: 1000,
  };
  it('offers undo only while the action can still be undone', () => {
    expect(standingEntry(row, 'Ada')).toMatchObject({
      kind: 'standing',
      undoId: 'sa1',
      outcome: null,
    });
    expect(standingEntry({ ...row, undoneAt: 2000 }, 'Ada')).toMatchObject({
      undoId: null,
      outcome: 'Undone',
    });
    expect(standingEntry({ ...row, undoable: false }, null).undoId).toBeNull();
  });
});
