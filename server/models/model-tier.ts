import { canonicalModel } from './model-identity.ts';
import { FAMILIES } from './openrouter-catalog.ts';
import { OPENROUTER } from './openrouter.ts';
import type { Tier } from './openrouter-catalog.ts';

export function modelTier({ provider, id }: { provider: string; id: string }): Tier | null {
  const canonical = provider === OPENROUTER ? id : canonicalModel({ provider, id });
  if (!canonical) return null;
  return (
    FAMILIES.find((family) => family.patterns.some((pattern) => pattern.test(canonical)))?.tier ??
    null
  );
}
