import type { DatabaseSync } from 'node:sqlite';

import type { AccountEntry, Readiness } from './subscription-types.ts';

const AUTH_FAILURE_VERDICTS = Object.freeze({
  apply: 'expire',
  unknown_account: 'ignore',
  stale_generation: 'ignore',
  signing_out: 'ignore',
  already_expired: 'ignore',
});

export function authFailureVerdict(
  entry: Readiness | undefined,
  provider: string,
  generation: number,
): keyof typeof AUTH_FAILURE_VERDICTS {
  if (!entry) return 'unknown_account';
  if (entry.generation !== generation) return 'stale_generation';
  if (entry.signingOut) return 'signing_out';
  return entry.expired.has(provider) ? 'already_expired' : 'apply';
}

export const expires = (entry: Readiness | undefined, provider: string, generation: number) =>
  AUTH_FAILURE_VERDICTS[authFailureVerdict(entry, provider, generation)] === 'expire';

export class SubscriptionExpiry {
  private readonly db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(
      'CREATE TABLE IF NOT EXISTS subscription_expiry (account TEXT NOT NULL, provider TEXT NOT NULL, PRIMARY KEY(account,provider))',
    );
  }
  providers(account: string): Set<string> {
    const rows = this.db
      .prepare('SELECT provider FROM subscription_expiry WHERE account=?')
      .all(account) as { provider: string }[];
    return new Set(rows.map((row) => row.provider));
  }
  latch(entry: Pick<AccountEntry, 'account' | 'expired'>, provider: string): void {
    entry.expired.add(provider);
    this.db
      .prepare('INSERT OR IGNORE INTO subscription_expiry (account,provider) VALUES (?,?)')
      .run(entry.account, provider);
  }
  renew(entry: Pick<AccountEntry, 'account' | 'expired'>, provider: string): void {
    this.db
      .prepare('DELETE FROM subscription_expiry WHERE account=? AND provider=?')
      .run(entry.account, provider);
    entry.expired.delete(provider);
  }
  forget(entry: Pick<AccountEntry, 'account' | 'expired'>): void {
    this.db.prepare('DELETE FROM subscription_expiry WHERE account=?').run(entry.account);
    entry.expired.clear();
  }
}
