import test from 'node:test';
import assert from 'node:assert/strict';
import { CurrencyConverter } from '../../server/spend/currency.ts';
import type { FxFetch } from '../../server/spend/index.ts';

const NOW = Date.parse('2026-11-05T14:00:00Z');
const json = (body: unknown, status = 200, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(body), { status, headers });
const frankfurter =
  (calls: string[]): FxFetch =>
  async (url) => {
    calls.push(String(url));
    const m = /\/v2\/rate\/([A-Z]+)\/([A-Z]+)\?providers=ECB(?:&date=(.+))?$/.exec(String(url));
    if (!m) return json({ status: 404, message: 'not found' }, 404);
    return json({
      date: m[3] ?? '2026-11-04',
      base: m[1],
      quote: m[2],
      rate: 22.215,
    });
  };

test('only the currency codes leave, never the amount, and the conversion is exact', async () => {
  const calls: string[] = [];
  const fx = new CurrencyConverter({ fetch: frankfurter(calls), now: () => NOW });
  const out = await fx.convert({ amount: 120, from: 'gbp', to: 'zar' });
  assert.equal(calls[0], 'https://api.frankfurter.dev/v2/rate/GBP/ZAR?providers=ECB');
  assert.equal(out.converted, '2665.80');
  assert.deepEqual([out.from, out.to, out.rate], ['GBP', 'ZAR', '22.215']);
});

test('upstream failures, redirects, junk and oversized bodies never become a rate', async () => {
  const make = (fetch: FxFetch) => new CurrencyConverter({ fetch, now: () => NOW });
  const ask = (fx: CurrencyConverter) => fx.convert({ amount: 1, from: 'GBP', to: 'ZAR' });
  await assert.rejects(ask(make(async () => json({}, 503))), /unavailable right now/);
  await assert.rejects(
    ask(make(async () => json({ date: '2026-11-04', rate: -1 }))),
    /could not be read/,
  );
  await assert.rejects(
    ask(make(async () => new Response('x'.repeat(200_000)))),
    /unexpectedly large/,
  );
  let options!: RequestInit;
  await ask(
    make(async (url, init) => {
      options = init;
      return json({ date: '2026-11-04', rate: 22 });
    }),
  );
  assert.equal(options.redirect, 'error');
  assert.ok(options.signal instanceof AbortSignal);
});
