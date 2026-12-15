import { describe, expect, it } from 'vitest';
import { priceInfo } from '@/data/model-choices';

describe('what a model costs', () => {
  it('shows a paid model’s real price, Price unknown instead of $0 when half is missing, and no number for a plan model', () => {
    expect(
      priceInfo({ payPerUse: true, price: { input: 0.0025, output: 0.8, cacheRead: 0.02 } }),
    ).toEqual({ kind: 'paid', input: '$0.0025', output: '$0.80', cacheRead: '$0.02' });
    for (const price of [null, { input: 0.2, output: null }])
      expect(priceInfo({ payPerUse: true, price })).toEqual({ kind: 'unknown' });
    expect(priceInfo({ payPerUse: false, price: { input: 5, output: 9 } })).toEqual({
      kind: 'included',
    });
  });
});
