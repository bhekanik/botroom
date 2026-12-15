import type { SecretState, SecretEvent } from './vault-types.ts';

export const VAULT_SECRET_TRANSITIONS: Readonly<
  Record<SecretState, Readonly<Partial<Record<SecretEvent, SecretState>>>>
> = Object.freeze({
  absent: Object.freeze({ save: 'active', add: 'active', remove: 'absent' }),
  active: Object.freeze({
    save: 'active',
    replace: 'active',
    allow: 'active',
    update: 'active',
    remove: 'absent',
  }),
});

export function decideSecretEvent(exists: boolean, event: SecretEvent) {
  const state = exists ? 'active' : 'absent',
    next = VAULT_SECRET_TRANSITIONS[state][event];
  if (next === undefined) return { disposition: 'refused', reason: exists ? 'exists' : 'missing' };
  return event === 'remove' && !exists
    ? { disposition: 'ignored', status: next }
    : { disposition: 'applied', status: next };
}
