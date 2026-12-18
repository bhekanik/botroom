import { describe, expect, it } from 'vitest';
import { search } from '@/routes';

describe('workspace search deep-link draft', () => {
  it('accepts bounded draft query parameters and drops oversized values', () => {
    expect(search.parse({ draft: 'Yes, draft the claim' }).draft).toBe('Yes, draft the claim');
    expect(search.parse({ draft: 'a'.repeat(4001) }).draft).toBeUndefined();
    expect(search.parse({}).draft).toBeUndefined();
  });
});
