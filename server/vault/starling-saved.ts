import { createHash } from 'node:crypto';
import type { Vault } from './vault.ts';
import type { DeclaredUse, SecretRow, StoredFields } from './vault-types.ts';

export const STARLING_HOST = 'api.starlingbank.com';
export const SAVED_STARLING = 'starling_read_token';
export const SAVED_USE = 'starling_saved_read';

export function savedScope(row: SecretRow) {
  if (row.name !== SAVED_STARLING) return null;
  const use = JSON.parse(row.uses) as DeclaredUse;
  const fields = JSON.parse(row.fields) as StoredFields;
  const bots = JSON.parse(row.bots) as string[];
  const botIds = Array.isArray(bots) ? [...new Set(bots)] : [];
  if (
    use.serverConnector !== undefined ||
    !Array.isArray(use.hosts) ||
    use.hosts.length !== 1 ||
    use.hosts[0] !== STARLING_HOST ||
    !Array.isArray(use.commands) ||
    use.commands.length !== 1 ||
    use.commands[0] !== 'curl' ||
    !botIds.length ||
    botIds.length > 64 ||
    botIds.some((id) => typeof id !== 'string' || !id.trim() || id === '*') ||
    !Array.isArray(fields) ||
    fields.length !== 1 ||
    fields[0].secret !== true
  )
    return null;
  return { botIds, field: fields[0].name };
}

function candidate(vault: Vault, account: string) {
  const row = vault.row(account, SAVED_STARLING);
  if (!row) return;
  const scope = savedScope(row);
  if (!scope || scope.botIds.some((botId) => !vault.owns?.(account, botId))) return;
  const reviews = vault.db
    .prepare(`SELECT botId,scopeAuditId,revokedAt FROM starling_credential_reviews
    WHERE account=? AND secretId=? AND secretVersion=? AND usage=? AND reviewedBy=account AND field=? AND host=?
    ORDER BY botId`)
    .all(account, row.id, row.version, SAVED_USE, scope.field, STARLING_HOST) as Array<{
    botId: string;
    scopeAuditId: number;
    revokedAt: number | null;
  }>;
  const activeBots = new Set(
    reviews
      .filter((review) => review.revokedAt === null && scope.botIds.includes(review.botId))
      .map((review) => review.botId),
  );
  const approved = activeBots.size === scope.botIds.length;
  if (activeBots.size === 0 && vault.row(account, 'starling_server_read')) return;
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([row.id, row.version, row.updated, scope, reviews]))
    .digest('hex');
  return { row, scope, fingerprint, approved };
}

export function savedStarlingView(vault: Vault, account: string) {
  const target = candidate(vault, account);
  if (!target) return;
  return {
    botId: target.scope.botIds[0]!,
    fingerprint: target.fingerprint,
    approved: target.approved,
  };
}

export function reviewSavedStarling(
  vault: Vault,
  account: string,
  change: { botId: string; fingerprint: string; action: 'approve' | 'revoke' },
) {
  vault.db.exec('BEGIN IMMEDIATE');
  try {
    const target = candidate(vault, account);
    const approve = change.action === 'approve';
    if (
      !target ||
      !target.scope.botIds.includes(change.botId) ||
      target.fingerprint !== change.fingerprint ||
      target.approved === approve ||
      (approve && !vault.available)
    )
      throw Object.assign(new Error('Starling access changed. Review the saved key again.'), {
        status: 409,
      });
    const { row, scope } = target;
    if (approve) {
      vault.db
        .prepare('DELETE FROM starling_credential_reviews WHERE account=? AND usage=?')
        .run(account, SAVED_USE);
      for (const botId of scope.botIds) {
        vault.record(account, 'starling_approved', row.name, {
          botId,
          detail: SAVED_USE,
        });
        vault.db
          .prepare(`INSERT INTO starling_credential_reviews
          (account,botId,reviewedBy,secretId,secretName,secretVersion,field,host,usage,scopeAuditId)
          VALUES (?,?,?,?,?,?,?,?,?,last_insert_rowid())`)
          .run(
            account,
            botId,
            account,
            row.id,
            row.name,
            row.version,
            scope.field,
            STARLING_HOST,
            SAVED_USE,
          );
      }
    } else {
      for (const botId of scope.botIds) {
        vault.record(account, 'starling_revoked', row.name, {
          botId,
          detail: SAVED_USE,
        });
      }
      vault.db
        .prepare(
          'UPDATE starling_credential_reviews SET revokedAt=? WHERE account=? AND secretId=? AND usage=?',
        )
        .run(vault.now(), account, row.id, SAVED_USE);
    }
    vault.db.exec('COMMIT');
  } catch (error) {
    if (vault.db.isTransaction) vault.db.exec('ROLLBACK');
    throw error;
  }
}
