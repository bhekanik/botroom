import { randomUUID } from 'node:crypto';

import { seal, open } from './provider-keys.ts';

import type { Sealed } from './provider-keys.ts';

import type { Vault } from './vault.ts';

import type { SecretIdentity, SecretField, SecretRow, StoredFields } from './vault-types.ts';

import { unreadable, aad } from './vault-secret-fields.ts';

export const RETIRED_MS = 15 * 60_000;

export function vaultValue(
  vault: Pick<Vault, 'db' | 'dataKey'>,
  row: SecretIdentity,
  field: string,
) {
  const sealed = vault.db
    .prepare('SELECT iv,ciphertext,tag FROM vault_values WHERE secretId=? AND field=?')
    .get(row.id, field) as Sealed | undefined;
  if (!sealed || !vault.dataKey) throw unreadable();
  try {
    return open({
      dataKey: vault.dataKey,
      associatedData: aad(row.account, row.id, row.name, field),
      ...sealed,
    });
  } catch {
    throw unreadable();
  }
}

export function vaultWriteValues(
  vault: Pick<Vault, 'dataKey' | 'db'>,
  row: SecretIdentity,
  fields: SecretField[],
  values: Record<string, string>,
) {
  for (const f of fields) {
    const sealed = seal(
      vault.dataKey!,
      aad(row.account, row.id, row.name, f.name),
      values[f.name]!,
    );
    vault.db
      .prepare(
        'INSERT INTO vault_values(secretId,field,iv,ciphertext,tag) VALUES (?,?,?,?,?) ON CONFLICT(secretId,field) DO UPDATE SET iv=excluded.iv,ciphertext=excluded.ciphertext,tag=excluded.tag',
      )
      .run(row.id, f.name, sealed.iv, sealed.ciphertext, sealed.tag);
  }
}

export function vaultRetire(
  vault: Pick<Vault, 'now' | 'db'>,
  row: SecretRow,
  secretFields: boolean,
) {
  const until = vault.now() + RETIRED_MS;
  for (const f of JSON.parse(row.fields) as StoredFields) {
    const old = vault.db
      .prepare('SELECT iv,ciphertext,tag FROM vault_values WHERE secretId=? AND field=?')
      .get(row.id, f.name) as Sealed | undefined;
    if (old)
      vault.db
        .prepare('INSERT INTO vault_retired VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(
          randomUUID(),
          row.account,
          row.id,
          row.name,
          f.name,
          f.secret && secretFields !== false ? 1 : 0,
          old.iv,
          old.ciphertext,
          old.tag,
          until,
        );
  }
}

export function vaultPurge(vault: Pick<Vault, 'db' | 'now'>) {
  vault.db.prepare('DELETE FROM vault_retired WHERE until<=?').run(vault.now());
}
