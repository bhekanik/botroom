import type { Vault } from './vault.ts';

import type { SecretRow, SecretView, StoredFields, DeclaredUse } from './vault-types.ts';

import { scopeOf } from './vault-secret-fields.ts';

export function vaultView(
  vault: Pick<Vault, 'dataKey' | 'value'>,
  row: SecretRow,
  { check = true }: { check?: boolean } = {},
): SecretView {
  let readable = true;
  if (!vault.dataKey) readable = false;
  else if (check) {
    try {
      for (const f of JSON.parse(row.fields) as StoredFields) vault.value(row, f.name);
    } catch {
      readable = false;
    }
  }
  return {
    id: row.id,
    name: row.name,
    label: row.label,
    purpose: row.purpose,
    fields: JSON.parse(row.fields) as StoredFields,
    use: JSON.parse(row.uses) as DeclaredUse,
    ...scopeOf(row),
    created: row.created,
    updated: row.updated,
    lastUsed: row.lastUsed,
    readable,
  };
}
