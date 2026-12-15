import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Costs, costRow, monthStart } from '../../server/spend/costs.ts';

const event = (overrides = {}) => ({
  account: 'owner',
  source: 'openrouter',
  kind: 'conversation',
  resource: 'openrouter/anthropic/claude-haiku-5.5',
  quantity: { inputTokens: 10, outputTokens: 5 },
  amountMicros: 42,
  pricing: 'metered',
  ...overrides,
});

test('a cost event is validated before it is written, including prototype keys and wrong types', () => {
  const costs = new Costs(new DatabaseSync(':memory:'));
  const saved = costs.record(
    event({ botId: 'bot', chatId: 'chat', runId: 'run', meta: { stopReason: 'stop' } }),
  );
  assert.equal(saved.currency, 'USD');
  assert.equal(saved.amountMicros, 42);
  assert.deepEqual(saved.quantity, { inputTokens: 10, outputTokens: 5 });
  for (const [bad, pattern] of [
    [{ ...event(), extra: 1 }, /unsupported field/],
    [JSON.parse('{"__proto__":{"polluted":true},"account":"owner"}'), /unsupported key/],
    [event({ source: 'gift' }), /source/],
    [event({ amountMicros: -1 }), /amount/],
    [event({ amountMicros: null }), /metered cost needs an amount/],
    [event({ quantity: { inputTokens: -3 } }), /non-negative/],
    [event({ currency: 'EUR' }), /USD/],
  ])
    assert.throws(() => costs.record(bad), pattern);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal(costs.db.prepare('SELECT COUNT(*) AS n FROM cost_events').get()!.n, 1);
});

test('meta never holds content: content-shaped keys and long text are refused', () => {
  for (const meta of [
    { content: 'hi' },
    { Message: 'x' },
    { note: 'x'.repeat(121) },
    { nested: { a: 1 } },
  ]) {
    assert.throws(
      () => costRow(event({ meta })),
      /content|short strings/,
      JSON.stringify(meta).slice(0, 40),
    );
  }
  assert.doesNotThrow(() =>
    costRow(event({ meta: { stopReason: 'toolUse', cached: true, attempt: 2, provider: null } })),
  );
});

test('the ledger is append-only: rows cannot be updated or deleted, and a repeated id keeps the first row', () => {
  const costs = new Costs(new DatabaseSync(':memory:'));
  const row = costs.record(event({ id: 'fixed-id' }));
  costs.record(event({ id: 'fixed-id', amountMicros: 9999 }));
  assert.equal(
    costs.db.prepare('SELECT amountMicros FROM cost_events WHERE id=?').get(row.id)!.amountMicros,
    42,
  );
  assert.throws(
    () => costs.db.prepare('UPDATE cost_events SET amountMicros=0').run(),
    /append-only/,
  );
  assert.throws(() => costs.db.prepare('DELETE FROM cost_events').run(), /append-only/);
  assert.equal(costs.db.prepare('SELECT COUNT(*) AS n FROM cost_events').get()!.n, 1);
});

test('summary covers one account only, for a range and a source', () => {
  let now = Date.UTC(2026, 10, 4, 12);
  const costs = new Costs(new DatabaseSync(':memory:'), { now: () => now });
  costs.record(event({ amountMicros: 100, at: Date.UTC(2026, 9, 30) }));
  costs.record(event({ amountMicros: 200 }));
  costs.record(event({ amountMicros: 300, source: 'speech', kind: 'transcription' }));
  costs.record(event({ account: 'account:b', amountMicros: 5000 }));
  const month = costs.summary({ account: 'owner', from: monthStart(now) });
  assert.deepEqual([month.amountMicros, month.events], [500, 2]);
  assert.equal(
    costs.summary({ account: 'owner', from: monthStart(now), source: 'openrouter' }).amountMicros,
    200,
  );
  assert.equal(costs.summary({ account: 'owner' }).amountMicros, 600);
  assert.equal(costs.summary({ account: 'account:nobody' }).events, 0);
  assert.throws(() => costs.summary({}), /account/);
  now = Date.UTC(2026, 11, 1);
  assert.equal(costs.summary({ account: 'owner', from: monthStart(now) }).amountMicros, 0);
});
