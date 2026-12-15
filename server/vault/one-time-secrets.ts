import type { DeclaredUse, SecretField } from './vault-types.ts';

export const ONE_TIME_SECRET_TTL_MS = 5 * 60_000;

export type OneTimeSecretInput = {
  requestId: string;
  account: string;
  botId: string;
  name: string;
  fields: SecretField[];
  uses: DeclaredUse;
  values: Record<string, string>;
};

type OneTimeSecretEntry = {
  requestId: string;
  account: string;
  botId: string;
  name: string;
  fields: SecretField[];
  uses: DeclaredUse;
  values: Map<string, string>;
  expiresAt: number;
};

export class OneTimeSecrets {
  declare entries: Map<string, OneTimeSecretEntry>;
  declare now: () => number;
  declare ttlMs: number;

  constructor({
    now = Date.now,
    ttlMs = ONE_TIME_SECRET_TTL_MS,
  }: { now?: () => number; ttlMs?: number } = {}) {
    this.entries = new Map();
    this.now = now;
    this.ttlMs = ttlMs;
  }

  #key(account: string, botId: string, name: string) {
    return `${account}\u0000${botId}\u0000${name}`;
  }

  purge(): void {
    const now = this.now();
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now || entry.values.size === 0) {
        entry.values.clear();
        this.entries.delete(key);
      }
    }
  }

  put(input: OneTimeSecretInput): void {
    this.purge();
    const values = new Map<string, string>();
    for (const field of input.fields) {
      const value = input.values[field.name];
      if (typeof value === 'string' && value.length > 0) values.set(field.name, value);
    }
    if (!values.size) return;
    this.entries.set(this.#key(input.account, input.botId, input.name), {
      requestId: input.requestId,
      account: input.account,
      botId: input.botId,
      name: input.name,
      fields: input.fields,
      uses: input.uses,
      values,
      expiresAt: this.now() + this.ttlMs,
    });
  }

  scoped(
    name: string,
    { account, botId }: { account: string; botId: string | null },
  ): { fields: string; uses: string } | null {
    this.purge();
    if (!botId) return null;
    const entry = this.entries.get(this.#key(account, botId, name));
    if (!entry) return null;
    return {
      fields: JSON.stringify(entry.fields),
      uses: JSON.stringify(entry.uses),
    };
  }

  consumeField(
    name: string,
    { account, botId, field = null }: { account: string; botId: string; field?: string | null },
  ): string | null {
    this.purge();
    const key = this.#key(account, botId, name);
    const entry = this.entries.get(key);
    if (!entry) return null;
    const fieldName = field ?? (entry.fields.length === 1 ? entry.fields[0]!.name : null);
    if (!fieldName) {
      throw new Error(
        `“${name}” has several fields (${entry.fields.map((f) => f.name).join(', ')}).`,
      );
    }
    const value = entry.values.get(fieldName);
    if (value === undefined) return null;
    entry.values.delete(fieldName);
    if (entry.values.size === 0) this.entries.delete(key);
    return value;
  }

  clearRequest(requestId: string): void {
    for (const [key, entry] of this.entries) {
      if (entry.requestId === requestId) {
        entry.values.clear();
        this.entries.delete(key);
      }
    }
  }

  redactionPairs(account: string): [string, string][] {
    this.purge();
    const pairs: [string, string][] = [];
    for (const entry of this.entries.values()) {
      if (entry.account !== account) continue;
      for (const field of entry.fields) {
        if (!field.secret) continue;
        const value = entry.values.get(field.name);
        if (value) pairs.push([entry.name, value]);
      }
    }
    return pairs;
  }
}
