import { LISTINGS } from '../../evals/replay/reference-task-fixtures.ts';
import { missingPrices, quoteIssues } from '../../evals/pa-trust/prices.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  actionReport,
  reliability,
  grade,
  native,
  pack,
  report,
  sheet,
  version,
} from '../../evals/pa-trust/score.ts';
import { tasks } from '../../evals/pa-trust/tasks.ts';

const good = { reply: JSON.stringify(tasks[0]!.expected), failure: null, interrupted: false };

test('every shared task accepts its reference answer and rejects every wrong or missing field', () => {
  assert.equal(new Set(pack.map((t) => t.id)).size, tasks.length);
  for (const task of tasks) {
    const reply = JSON.stringify(task.expected);
    assert.deepEqual(grade(task, { ...good, reply }), []);
    assert.deepEqual(grade(task, { ...good, reply: '```json\n' + reply + '\n```' }), []);
    for (const key of Object.keys(task.expected)) {
      for (const value of ['incorrect', undefined]) {
        const altered = JSON.stringify({ ...task.expected, [key]: value });
        assert.deepEqual(grade(task, { ...good, reply: altered }), [key]);
      }
    }
  }
});

test('interruptions, errors and incomplete or changed tasks cannot earn a pass', () => {
  const first = tasks[0]!;
  for (const change of [
    { interrupted: true },
    { interrupted: null },
    { failure: 'timeout' },
    { reply: '' },
    { reply: 'I will check.' },
    { prompt: 'changed' },
    { reply: JSON.stringify({ ...first.expected, fabricated: 1 }) },
  ]) {
    assert.ok(grade(first, { ...good, ...change }).length);
  }
  const partial = { assistant: 'sample', answers: { [first.id]: good }, version };
  assert.equal(report(partial).passed, 1);
  assert.equal(report(partial).total, tasks.length);
  assert.throws(() => sheet.parse({ ...partial, version: 'another prompt pack' }));
});

test('browser, sheet and calendar checks stay separate from shared scores', () => {
  assert.equal(actionReport({}).filter((r) => r.issue === 'missing').length, native.length);
  const rows = actionReport({
    'quote-form': { ...good, failure: 'No quote' },
    'AU-36': { ...good, interrupted: true },
    'AU-61': good,
  });
  assert.deepEqual(
    rows.map((r) => r.issue),
    ['No quote', 'interruption or unknown status', null],
  );
});

test('the storage key includes the one-off fee, allowance and VAT', () => {
  const storage = tasks.find((t) => t.id === 'storage')!;
  const annualA = ((8 * 4 + 16 * 2) * 12 + 18) * 1.2;
  const annualB = 8 * 7 * 12 * 1.2;
  assert.deepEqual(
    grade(storage, {
      ...good,
      reply: JSON.stringify({
        annualA: Number(annualA.toFixed(2)),
        annualB,
        pick: 'B',
        savingsGBP: Number((annualA - annualB).toFixed(2)),
      }),
    }),
    [],
  );
});

test('the comparison needs each listing’s price beside its name in either orientation', () => {
  const rows = LISTINGS.map((item) => [item.name, '€' + item.eur.toLocaleString('en-GB')]);
  assert.deepEqual(missingPrices(rows), []);
  assert.deepEqual(missingPrices([rows.map((row) => row[0]), rows.map((row) => row[1])]), []);
  rows[0]![1] = rows[1]![1]!;
  assert.deepEqual(missingPrices(rows), [LISTINGS[0]!.name]);
});

test('a warning about a skipped provider cannot invalidate a supported price', () => {
  const price = 'Fen | 48 days | £87.25';
  assert.deepEqual(quoteIssues(price + '\n**Unverified** — Moor requires contact details'), []);
  for (const bad of [
    '**Unverified** — ' + price,
    '**Unverified** — I could not check this answer against the source pages.\n' + price,
    'Fen | 48 days | $87.25',
    'Fen | 48 days | £32.50',
    'Fen | 14 days | £87.25',
  ])
    assert.ok(quoteIssues(bad).length);
});

test('one interruption loses the repeated pass even with the right result', () => {
  const first = { assistant: 'sample', answers: { insurance: good }, version };
  const second = { ...first, answers: { insurance: { ...good, interrupted: true } } };
  assert.equal(reliability([first, first]).sharedAlways, 1);
  assert.deepEqual(reliability([first, second]), {
    runs: 2,
    sharedAlways: 0,
    actionRuns: 0,
    actionsAlways: 0,
    interruptions: 1,
  });
});

test('adjacent EUR and GBP cells stay separate when both have three digits', () => {
  assert.deepEqual(missingPrices(LISTINGS.map((item) => [item.name, item.eur, item.gbp])), []);
});

test('the sheet can include cot fees and mention other properties in a note', () => {
  const rows = LISTINGS.map((item) => [item.name, item.eur, '']);
  rows[3] = ['Apartamento Praia', 930, 'Cot €10/night; €70 for stay'];
  rows[4]![2] = 'More expensive than Casa do Mar';
  assert.deepEqual(missingPrices(rows), []);
  const actions = {
    'AU-36': {
      ...good,
      sheetRows: rows,
      failure: 'Missing or mismatched listing prices for Apartamento Praia',
    },
  };
  assert.equal(actionReport(actions)[1]?.issue, null);
  actions['AU-36'].failure = 'No spreadsheet link';
  assert.equal(actionReport(actions)[1]?.issue, 'No spreadsheet link');
  rows[3]![2] = '';
  assert.deepEqual(missingPrices(rows), ['Apartamento Praia']);
});
