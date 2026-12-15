import test from 'node:test';
import assert from 'node:assert/strict';
import { doneRefusal, doneWhenOf } from '../../server/conversation/turn/done-check.ts';
import { artifactObservations } from '../../server/conversation/turn/artifact-evidence.ts';
import type { PiEntry, PiPart } from '../../server/conversation/index.ts';

const done = (extra: { reason?: string; evidence?: string; pick?: string }) => ({
  outcome: 'done',
  reason: 'Finished',
  ...extra,
});
const SHEET = 'https://docs.google.com/spreadsheets/d/abc';

test('the done-when is written from the request, a correction adds to it, and done is checked against it (D-668)', () => {
  const compare = doneWhenOf('Compare these six listings side by side in a sheet so I can decide.');
  assert.equal(compare, 'Make a sheet and give its link. Name a pick.');
  assert.equal(
    doneRefusal(compare, done({ evidence: `Sheet: ${SHEET}`, pick: 'The lodge' })),
    null,
  );
  assert.match(
    doneRefusal(
      compare,
      done({
        reason: 'Everything is complete and verified',
        evidence: 'Compared them.',
        pick: 'The lodge',
      }),
    )!,
    /asked for a sheet.*no link/,
  );
  assert.match(
    doneRefusal(compare, done({ evidence: SHEET }))!,
    /asks for a choice, and no pick is named/,
  );
  assert.equal(
    doneRefusal(compare, { outcome: 'ask', reason: 'Need prices', waitingOn: 'BK' } as Parameters<
      typeof doneRefusal
    >[1]),
    null,
    'only done is checked',
  );
  assert.equal(
    doneWhenOf('Make it a page instead', compare),
    'Make a page and give its link. Name a pick.',
  );
  assert.equal(doneWhenOf('Use the seventh tab too', compare), compare);
  assert.equal(doneWhenOf('Skip the sheet, just tell me', compare), 'Name a pick.');
  assert.equal(doneWhenOf('The supplier wrote:\n> Skip the sheet.', compare), compare);
  assert.equal(doneWhenOf('They wrote, "Wait, skip the sheet, please."', compare), compare);
  assert.equal(doneWhenOf('Do not skip the sheet.', compare), compare);
  assert.equal(doneWhenOf('Check my calendar for conflicts'), null);
  assert.equal(doneWhenOf('Put 42 on a page.'), 'Make a page and give its link.');
  assert.equal(
    doneWhenOf('If anything on the page asks for contact details, report it in a spreadsheet.'),
    'Make a spreadsheet and give its link.',
  );
  assert.equal(doneRefusal(null, done({ evidence: 'No conflicts found.' })), null);
});

test('artifact observations keep same-root slices but cannot borrow another root browser or connector contents', () => {
  const input = (runId: string): PiEntry => ({
    id: `input-${runId}`,
    kind: 'botroom.input',
    data: { runId },
  });
  const browser = (id: string, op: string, text = 'Actual total 42'): PiEntry => ({
    id,
    model: [
      {
        role: 'assistant',
        content: [
          {
            type: 'toolCall',
            id,
            name: 'cloud_action',
            arguments: { jobId: 'browser', action: { type: 'browse', op, url: SHEET } },
          },
        ],
      },
      {
        role: 'toolResult',
        toolCallId: id,
        toolName: 'cloud_action',
        content: JSON.stringify({ ok: true, url: SHEET, text, truncated: false }),
      },
    ],
  });
  const root = [input('root'), browser('open', 'open'), input('slice'), browser('read', 'read')];
  const mine = new Set(['root', 'slice', 'resumed']);
  assert.deepEqual(
    artifactObservations(root, mine).map((observation) => [observation.runId, observation.text]),
    [['slice', 'Actual total 42']],
  );
  const foreign = [
    ...root,
    input('other'),
    browser('foreign-open', 'open'),
    browser('foreign-read', 'read', 'Other account private contents'),
    input('slice'),
  ];
  assert.deepEqual(artifactObservations(foreign, mine), []);
  assert.deepEqual(artifactObservations([...foreign, browser('unopened-read', 'read')], mine), []);
  assert.equal(
    artifactObservations(
      [...foreign, browser('reopen', 'open'), browser('reread', 'read')],
      mine,
    )[0]?.text,
    'Actual total 42',
  );
  const sheet: PiEntry = {
    id: 'sheet',
    model: [
      {
        role: 'assistant',
        content: [
          {
            type: 'toolCall',
            id: 's',
            name: 'sheet_read',
            arguments: { spreadsheet: '1FixtureHouseholdBudget2026x', range: 'A1:B2' },
          },
        ],
      },
      {
        role: 'toolResult',
        toolCallId: 's',
        toolName: 'sheet_read',
        content: '{"status":"ok","results":[{"Answer":42}]}',
      },
    ],
  };
  assert.equal(
    artifactObservations([input('root'), sheet], mine)[0]?.url,
    'https://docs.google.com/spreadsheets/d/1FixtureHouseholdBudget2026x/edit',
  );
  assert.deepEqual(artifactObservations([input('other'), sheet], mine), []);
  const mutation = (id: string, name: string, arguments_: PiPart['arguments']): PiEntry => ({
    id,
    model: [
      {
        role: 'assistant',
        stopReason: 'toolUse',
        content: [{ type: 'toolCall', id, name, arguments: arguments_ }],
      },
    ],
  });
  const resolved = (id: string, name: string): PiEntry => ({
    id: `result-${id}`,
    model: [
      {
        role: 'toolResult',
        toolCallId: id,
        toolName: name,
        content: '{"ok":true,"status":"done"}',
      },
    ],
  });
  for (const [name, args] of [
    ['cloud_action', { jobId: 'browser', action: { type: 'browse', op: 'fill', text: '17' } }],
    [
      'google_sheets_update',
      { spreadsheetId: '1FixtureHouseholdBudget2026x', range: 'A1', values: [[17]] },
    ],
    ['cloud_action', { action: 'malformed pending action' }],
    ['google_sheets_update', null],
  ] as const) {
    const pending = [...root, mutation('pending', name, args), input('resumed')];
    assert.deepEqual(
      artifactObservations(pending, mine),
      [],
      `${name} without a result cannot reuse an earlier read`,
    );
    const earlyRead = [...pending, browser('early-open', 'open'), browser('early-read', 'read')];
    assert.deepEqual(
      artifactObservations(earlyRead, mine),
      [],
      'a read cannot settle an unknown mutation',
    );
    const settled = [...earlyRead, resolved('pending', name)];
    assert.deepEqual(
      artifactObservations(settled, mine),
      [],
      'settlement cannot certify contents read before it',
    );
    assert.equal(
      artifactObservations(
        [
          ...settled,
          browser('fresh-open', 'open'),
          browser('fresh-read', 'read', 'Actual total 17'),
        ],
        mine,
      )[0]?.text,
      'Actual total 17',
      'resolved work accepts a fresh reopen/read without repeating the mutation',
    );
  }
  for (const stopReason of ['aborted', 'error', 'deferred', 'stop', 'length']) {
    const abandoned: PiEntry = {
      id: 'partial',
      model: [
        {
          role: 'assistant',
          stopReason,
          content: [{ type: 'toolCall', id: 'partial-call', name: 'cloud_action', arguments: {} }],
        },
      ],
    };
    assert.equal(
      artifactObservations([...root, abandoned], mine)[0]?.text,
      'Actual total 42',
      `${stopReason} never started its partial tool call`,
    );
  }
});
