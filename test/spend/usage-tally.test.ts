import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Costs } from '../../server/spend/costs.ts';
import { CostBudgets } from '../../server/spend/cost-budgets.ts';
import { usageReport } from '../../server/spend/usage-report.ts';
import type { CostEventInput } from '../../server/spend/costs.ts';

const ev = (at: number, extra: Partial<CostEventInput> = {}): CostEventInput => ({
  account: 'owner',
  at,
  botId: 'b',
  chatId: 'c',
  runId: `r${at % 7}`,
  source: 'cloud_computer',
  kind: 'computer_time',
  resource: 'e2b/sandbox',
  quantity: { seconds: (at % 1000) / 7 },
  amountMicros: at % 997,
  pricing: 'metered',
  meta: { via: 'owner' },
  ...extra,
});

test('a held usage report never serves a stale total: late, backdated and outside writes show on the next read', () => {
  const db = new DatabaseSync(':memory:');
  const held = new Costs(db),
    budgets = new CostBudgets(db, { costs: held });
  const now = Date.UTC(2026, 10, 20, 12);
  const report = (costs: Costs, month: string | null, at = now) =>
    JSON.stringify(
      usageReport({
        costs,
        budgets,
        account: 'owner',
        owner: true,
        month,
        now: at,
        caps: { cloudMetered: true },
      }),
    );
  const same = (label: string, at = now) => {
    for (const month of [null, '2026-10'])
      assert.equal(report(held, month, at), report(new Costs(db), month, at), `${label} ${month}`);
  };
  for (let day = 1; day < 50; day += 1) held.record(ev(Date.UTC(2026, 9, day, 9) + day));
  held.record(ev(now + 86_400_000));
  same('first read');
  held.record(ev(now - 3_600_000));
  same('an event before one already counted');
  held.record(ev(Date.UTC(2026, 9, 3)));
  same('a backdated event in last month');
  new Costs(db).record(ev(now + 1000, { source: 'speech', kind: 'transcription' }));
  same('an event written through another ledger', now + 2000);
  same('time reaches a future event', now + 86_400_001);
  const lines = (caps: Parameters<typeof usageReport>[0]['caps']) =>
    usageReport({ costs: held, budgets, account: 'owner', owner: true, now, caps }).budgets.map(
      (line) => `${line.source}:${line.capMicros}`,
    );
  assert.deepEqual(lines({}), ['speech:null']);
  budgets.setCap('owner', 'speech', 3);
  assert.deepEqual(lines({ openrouterCap: () => null }), ['openrouter:null', 'speech:3000000']);
});

test('a held usage report matches a full build after a due future event, a zero-cost owner-key call and ids reused after a rollback', () => {
  const now = Date.UTC(2026, 11, 3, 12);
  const setup = () => {
    const db = new DatabaseSync(':memory:');
    const held = new Costs(db),
      budgets = new CostBudgets(db, { costs: held });
    const same = (label: string, at = now) => {
      const report = (costs: Costs) =>
        JSON.stringify(usageReport({ costs, budgets, account: 'owner', owner: true, now: at }));
      assert.equal(report(held), report(new Costs(db)), label);
    };
    return { db, held, same };
  };
  const seconds = (at: number, value: number) =>
    ev(at, {
      source: 'worker_computer',
      amountMicros: null,
      pricing: 'free',
      quantity: { seconds: value },
    });
  const future = setup();
  future.held.record(seconds(now + 1_000_000, 0.1));
  future.held.record(seconds(now - 2_000_000, 0.2));
  future.held.record(seconds(now - 1_000_000, 0.3));
  future.same('before the future event');
  future.same('the future event is due', now + 2_000_000);
  const zero = setup();
  const call = (amountMicros: number) =>
    ev(now - 1000, {
      source: 'openrouter',
      kind: 'conversation',
      resource: 'openrouter/x',
      amountMicros,
      meta: { via: 'owner' },
    });
  zero.held.record(call(1));
  zero.same('one owner-key call');
  zero.held.record(call(0));
  zero.same('a zero-cost owner-key call');
  const reuse = setup();
  reuse.held.record(ev(now - 3000, { amountMicros: 1 }));
  reuse.same('base');
  reuse.db.exec('BEGIN');
  reuse.held.record(ev(now - 2000, { id: 'reuse', amountMicros: 100 }));
  reuse.same('inside the transaction');
  reuse.db.exec('ROLLBACK');
  reuse.held.record(ev(now - 2000, { id: 'reuse', amountMicros: 7 }));
  reuse.same('the id reused after the rollback');
  reuse.held.record(ev(now - 1000, { amountMicros: 2 }));
  reuse.same('a later append');
  const tail = setup();
  const paid = (at: number, id: string | undefined, amountMicros: number) =>
    ev(at, {
      ...(id ? { id } : {}),
      source: 'openrouter',
      kind: 'conversation',
      resource: 'openrouter/x',
      amountMicros,
      meta: { via: 'owner', outcome: 'ok' },
    });
  tail.held.record(paid(now - 3000, undefined, 1));
  tail.same('base before the tail');
  tail.db.exec('BEGIN');
  tail.held.record(paid(now - 2000, 'changed', 100));
  tail.held.record(paid(now - 1000, 'tail', 2));
  tail.same('two rows inside the transaction');
  tail.db.exec('ROLLBACK');
  tail.held.record(paid(now - 2000, 'changed', 7));
  tail.held.record(paid(now - 1000, 'tail', 2));
  tail.same('the same ids again after the rollback');
  tail.held.record(paid(now - 500, undefined, 3));
  tail.same('an append after that');
});

test('a row another connection commits while a window loads is counted once', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'usage-tally-')), 'costs.sqlite');
  const db = new DatabaseSync(file),
    other = new DatabaseSync(file);
  try {
    const held = new Costs(db),
      budgets = new CostBudgets(db, { costs: held }),
      writer = new Costs(other);
    const now = Date.UTC(2026, 11, 3, 12);
    const paid = (at: number, amountMicros: number) =>
      ev(at, {
        source: 'openrouter',
        kind: 'conversation',
        resource: 'openrouter/x',
        amountMicros,
        meta: { via: 'owner', outcome: 'ok' },
      });
    const report = (costs: Costs, at: number) =>
      JSON.stringify(usageReport({ costs, budgets, account: 'owner', owner: true, now: at }));
    held.record(paid(now - 3000, 1));
    for (const load of ['workspaceTotals', 'viaOwner'] as const) {
      const original = held[load].bind(held) as (range: never) => unknown;
      let once = true;
      Object.assign(held, {
        [load]: (range: never) => {
          if (once) writer.record(paid(now - 2000, 2));
          once = false;
          return original(range);
        },
      });
    }
    report(held, now);
    held.record(paid(now - 1000, 4));
    assert.equal(report(held, now + 1000), report(new Costs(db), now + 1000));
  } finally {
    db.close();
    other.close();
  }
});
