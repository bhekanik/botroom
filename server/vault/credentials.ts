import type { DatabaseSync } from 'node:sqlite';
import { WORKSPACE_OWNER, SELF, HOUSEHOLD_OWNER } from '../access/index.ts';
import { CREDENTIALS as SPEECH_CREDENTIALS, TOKEN_CREDENTIALS } from './speech-credentials.ts';
import type { ProviderKeys } from './provider-keys.ts';

type KeyStore = Pick<ProviderKeys, 'keyId' | 'get'>;
export type HeldCredential = { keyId: string; get: () => string | null };
export type AccountCredential = {
  credential: HeldCredential | null;
  owner: typeof SELF | typeof HOUSEHOLD_OWNER;
};

export const CHATGPT = 'chatgpt';
export const FIRECRAWL = 'firecrawl';
export const FALLS_BACK = Object.freeze(
  new Set([
    'openrouter',
    'tavily',
    CHATGPT,
    FIRECRAWL,
    ...SPEECH_CREDENTIALS.filter((credential) => !TOKEN_CREDENTIALS.has(credential)),
  ]),
);

export const CUSTOM_PREFIX = 'custom-';
export const isCustomProvider = (value: unknown) =>
  typeof value === 'string' && /^custom-[0-9a-f]{10}$/.test(value);
export const fallsBack = (service: string) => FALLS_BACK.has(service) || isCustomProvider(service);

export const viaMeta = (via: unknown): { via?: 'owner' } =>
  via === HOUSEHOLD_OWNER ? { via: 'owner' } : {};

export class Credentials {
  declare db: DatabaseSync;
  declare keys: KeyStore;
  declare owner: string;
  constructor({
    db,
    keys,
    owner = WORKSPACE_OWNER,
  }: {
    db: DatabaseSync;
    keys: KeyStore;
    owner?: string;
  }) {
    Object.assign(this, { db, keys, owner });
    db.exec(
      'CREATE TABLE IF NOT EXISTS household_sharing_off (service TEXT PRIMARY KEY, changed INTEGER NOT NULL)',
    );
  }

  shared(service: string) {
    return (
      fallsBack(service) &&
      !this.db.prepare('SELECT 1 FROM household_sharing_off WHERE service=?').get(service)
    );
  }
  setShared(service: string, enabled: unknown, now = Date.now()) {
    if (!fallsBack(service)) throw new Error('That service can’t be shared with the household.');
    if (typeof enabled !== 'boolean') throw new Error('Say whether the household can use it.');
    if (enabled) this.db.prepare('DELETE FROM household_sharing_off WHERE service=?').run(service);
    else
      this.db
        .prepare(
          'INSERT INTO household_sharing_off VALUES (?,?) ON CONFLICT(service) DO UPDATE SET changed=excluded.changed',
        )
        .run(service, now);
  }

  forAccount(account: string, service: string): AccountCredential {
    const own = this.keys.keyId(account, service);
    if (own) return { credential: this.#hold(account, service, own), owner: SELF };
    if (account === this.owner || !fallsBack(service) || !this.shared(service))
      return { credential: null, owner: SELF };
    const theirs = this.keys.keyId(this.owner, service);
    return theirs
      ? { credential: this.#hold(this.owner, service, theirs), owner: HOUSEHOLD_OWNER }
      : { credential: null, owner: SELF };
  }
  #hold(holder: string, service: string, keyId: string): HeldCredential {
    return { keyId, get: () => this.keys.get(holder, service) };
  }
}
