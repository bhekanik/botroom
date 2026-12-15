import type { Vault } from './vault.ts';

import type { BotUse, StoredFields } from './vault-types.ts';

import { secretRefs, unreadable, substitute } from './vault-secret-fields.ts';

export function vaultResolve(
  vault: Pick<Vault, 'dataKey' | 'check' | 'value' | 'now' | 'db' | 'record'>,
  command: string,
  {
    account,
    botId,
    chatId = null,
    jobId = null,
    hosts = null,
  }: BotUse & {
    chatId?: string | null;
    jobId?: string | null;
    hosts?: readonly unknown[] | null;
  },
) {
  if (!secretRefs(command).length) return command;
  if (!vault.dataKey) throw unreadable();
  const { rows } = vault.check(command, { account, botId });
  const result = substitute(command, (ref) => {
    const row = rows.get(ref.name)!;
    return vault.value(row, ref.field ?? (JSON.parse(row.fields) as StoredFields)[0].name);
  });
  const now = vault.now();
  const known = Array.isArray(hosts) ? hosts.filter((h) => typeof h === 'string' && h) : [];
  const detail = `Sent to the computer for one command${known.length ? ` on ${known.slice(0, 3).join(', ')}${known.length > 3 ? ` and ${known.length - 3} more` : ''}` : ''}.`;
  for (const [name, row] of rows) {
    vault.db.prepare('UPDATE vault_secrets SET lastUsed=? WHERE id=?').run(now, row.id);
    vault.record(account, 'used', name, { botId, chatId, jobId, detail });
  }
  return result;
}

export function vaultFillValue(
  vault: Pick<Vault, 'dataKey' | 'check' | 'value' | 'db' | 'now' | 'record' | 'oneTime'>,
  name: string,
  {
    account,
    botId,
    chatId = null,
    jobId = null,
    host,
    field = null,
  }: BotUse & {
    chatId?: string | null;
    jobId?: string | null;
    host?: string | null;
    field?: string | null;
  },
) {
  if (botId) {
    const ephemeral = vault.oneTime.consumeField(name, { account, botId, field });
    if (ephemeral !== null) {
      vault.record(account, 'used_once', name, {
        botId,
        chatId,
        jobId,
        detail: `Filled one-time input into a page${host ? ` on ${host}` : ''}.`,
      });
      return ephemeral;
    }
  }
  if (!vault.dataKey) throw unreadable();
  const row = vault
    .check(field ? `{{secret:${name}.${field}}}` : `{{secret:${name}}}`, {
      account,
      botId,
    })
    .rows.get(name)!;
  const value = vault.value(row, field ?? (JSON.parse(row.fields) as StoredFields)[0].name);
  vault.db.prepare('UPDATE vault_secrets SET lastUsed=? WHERE id=?').run(vault.now(), row.id);
  vault.record(account, 'used', name, {
    botId,
    chatId,
    jobId,
    detail: `Filled into a page${host ? ` on ${host}` : ''}.`,
  });
  return value;
}
