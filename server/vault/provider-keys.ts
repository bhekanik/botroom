import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

const SALT = Buffer.from('botroom provider keys', 'utf8');
const CONTEXT = Buffer.from('botroom/provider-keys/v1 aes-256-gcm', 'utf8');
const VERSION = 1;

export type Sealed = { iv: Uint8Array; ciphertext: Uint8Array; tag: Uint8Array };
type ProviderKeyRow = Sealed & {
  account: string;
  provider: string;
  version: number;
  last4: string;
  keyId: string;
  updated: number;
};
export type ProviderKeyStatus =
  | { connected: false }
  | { connected: true; readable: boolean; last4: string; keyId: string; updated: number };

export function deriveDataKey(
  secret: unknown,
  { salt = SALT, context = CONTEXT }: { salt?: Uint8Array; context?: Uint8Array } = {},
): Buffer {
  if (typeof secret !== 'string' || secret.length < 16)
    throw new Error('Key storage needs the server secret (BETTER_AUTH_SECRET).');
  return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), salt, context, 32));
}
const aad = (account: string, provider: string) => Buffer.from(`${account}\0${provider}`, 'utf8');

export function seal(dataKey: Uint8Array, associatedData: Uint8Array, plaintext: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', dataKey, iv);
  cipher.setAAD(associatedData);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return { iv, ciphertext, tag: cipher.getAuthTag() };
}
export function open({
  dataKey,
  associatedData,
  iv,
  ciphertext,
  tag,
}: Sealed & { dataKey: Uint8Array; associatedData: Uint8Array }): string {
  const decipher = createDecipheriv('aes-256-gcm', dataKey, Buffer.from(iv));
  decipher.setAAD(associatedData);
  decipher.setAuthTag(Buffer.from(tag));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext)), decipher.final()]).toString(
    'utf8',
  );
}
export const encryptKey = (
  dataKey: Uint8Array,
  account: string,
  provider: string,
  plaintext: string,
) => seal(dataKey, aad(account, provider), plaintext);
export const decryptKey = (
  dataKey: Uint8Array,
  account: string,
  provider: string,
  sealed: Sealed,
) => open({ dataKey, associatedData: aad(account, provider), ...sealed });

export class ProviderKeys {
  declare db: DatabaseSync;
  declare now: () => number;
  declare dataKey: Buffer | null;
  constructor(db: DatabaseSync, secret: unknown, { now = Date.now }: { now?: () => number } = {}) {
    this.db = db;
    this.now = now;
    this.dataKey = secret ? deriveDataKey(secret) : null;
    db.exec(`CREATE TABLE IF NOT EXISTS provider_keys (
      account TEXT NOT NULL, provider TEXT NOT NULL, version INTEGER NOT NULL,
      iv BLOB NOT NULL, ciphertext BLOB NOT NULL, tag BLOB NOT NULL,
      last4 TEXT NOT NULL, keyId TEXT NOT NULL, updated INTEGER NOT NULL,
      PRIMARY KEY(account, provider))`);
  }
  get available() {
    return this.dataKey !== null;
  }
  set(account: string, provider: string, key: string): ProviderKeyStatus {
    if (!this.dataKey) throw new Error('Key storage needs the server secret (BETTER_AUTH_SECRET).');
    const sealed = encryptKey(this.dataKey, account, provider, key);
    this.db
      .prepare(`INSERT INTO provider_keys VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(account, provider) DO UPDATE SET
      version=excluded.version, iv=excluded.iv, ciphertext=excluded.ciphertext, tag=excluded.tag, last4=excluded.last4, keyId=excluded.keyId, updated=excluded.updated`)
      .run(
        account,
        provider,
        VERSION,
        sealed.iv,
        sealed.ciphertext,
        sealed.tag,
        key.slice(-4),
        randomUUID(),
        this.now(),
      );
    return this.status(account, provider);
  }
  get(account: string, provider: string): string | null {
    const row = this.db
      .prepare('SELECT * FROM provider_keys WHERE account=? AND provider=?')
      .get(account, provider) as ProviderKeyRow | undefined;
    if (!row) return null;
    const unreadable = () =>
      new Error(
        provider === 'openrouter'
          ? 'Your saved OpenRouter key can’t be read. Remove it and add it again in Settings → Models.'
          : provider.startsWith('custom-')
            ? 'The saved key for one of your OpenAI-compatible providers can’t be read. Remove the provider and add it again in Settings → Models.'
            : provider === 'treg'
              ? 'Your saved Treg key can’t be read. Replace it in Settings → Tools → Web search.'
              : provider === 'tavily'
                ? 'Your saved Tavily key can’t be read. Remove it and add it again in Settings → Tools → Web search.'
                : `Your saved ${provider} key can’t be read. Remove it and add it again in Settings → Tools → Voice.`,
      );
    if (!this.dataKey || row.version !== VERSION) throw unreadable();
    try {
      return decryptKey(this.dataKey, account, provider, row);
    } catch {
      throw unreadable();
    }
  }
  status(account: string, provider: string): ProviderKeyStatus {
    const row = this.db
      .prepare('SELECT last4, keyId, updated FROM provider_keys WHERE account=? AND provider=?')
      .get(account, provider) as Pick<ProviderKeyRow, 'last4' | 'keyId' | 'updated'> | undefined;
    if (!row) return { connected: false };
    let readable = true;
    try {
      this.get(account, provider);
    } catch {
      readable = false;
    }
    return { connected: true, readable, last4: row.last4, keyId: row.keyId, updated: row.updated };
  }
  keyId(account: string, provider: string): string | null {
    return (
      (
        this.db
          .prepare('SELECT keyId FROM provider_keys WHERE account=? AND provider=?')
          .get(account, provider) as Pick<ProviderKeyRow, 'keyId'> | undefined
      )?.keyId ?? null
    );
  }
  remove(account: string, provider: string) {
    return (
      this.db
        .prepare('DELETE FROM provider_keys WHERE account=? AND provider=?')
        .run(account, provider).changes > 0
    );
  }
  any(provider: string) {
    return !!this.db.prepare('SELECT 1 FROM provider_keys WHERE provider=? LIMIT 1').get(provider);
  }
}
