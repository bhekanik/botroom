import type { Vault } from './vault.ts';
import type { BotUse, DeclaredUse, ServerCredentialUse, StoredFields } from './vault-types.ts';

import { SAVED_USE, STARLING_HOST, savedScope } from './starling-saved.ts';
export { STARLING_HOST };
export const STARLING_USE: ServerCredentialUse = 'starling_read';

export const STARLING_REVIEW_SCHEMA = `CREATE TABLE IF NOT EXISTS starling_credential_reviews (
  account TEXT NOT NULL,
  botId TEXT NOT NULL,
  reviewedBy TEXT NOT NULL,
  secretId TEXT NOT NULL,
  secretName TEXT NOT NULL,
  secretVersion INTEGER NOT NULL,
  field TEXT NOT NULL,
  host TEXT NOT NULL,
  usage TEXT NOT NULL,
  scopeAuditId INTEGER NOT NULL,
  revokedAt INTEGER,
  PRIMARY KEY (account, botId)
);
CREATE TRIGGER IF NOT EXISTS invalidate_saved_starling
AFTER UPDATE OF uses,fields,version ON vault_secrets
WHEN OLD.uses<>NEW.uses OR OLD.fields<>NEW.fields OR OLD.version<>NEW.version
BEGIN
  DELETE FROM starling_credential_reviews WHERE secretId=OLD.id AND usage='${SAVED_USE}';
END;
CREATE TRIGGER IF NOT EXISTS prune_saved_starling_bots
AFTER UPDATE OF bots ON vault_secrets
WHEN OLD.bots<>NEW.bots
BEGIN
  DELETE FROM starling_credential_reviews
  WHERE secretId=OLD.id AND usage='${SAVED_USE}'
    AND (
      NEW.bots='["*"]'
      OR NOT EXISTS (
        SELECT 1 FROM json_each(NEW.bots) WHERE value=starling_credential_reviews.botId
      )
    );
END`;

export function ensureStarlingReviewSchema(db: Vault['db']) {
  const existing = db
    .prepare(
      `SELECT sql FROM sqlite_master WHERE type='trigger' AND name='invalidate_saved_starling'`,
    )
    .get() as { sql?: string } | undefined;
  if (existing?.sql?.includes('OLD.bots<>NEW.bots')) {
    db.exec('DROP TRIGGER IF EXISTS invalidate_saved_starling');
  }
  db.exec(STARLING_REVIEW_SCHEMA);
}

type Review = {
  usage: string;
  secretId: string;
  secretName: string;
  secretVersion: number;
  field: string;
  scopeAuditId: number;
};

export function starlingScopeAuditId(vault: Vault, account: string, name: string): number {
  const row = vault.db
    .prepare(
      `SELECT coalesce(max(id), 0) AS id FROM vault_audit WHERE account=? AND name=?
     AND event IN ('scope_changed', 'use_changed', 'deleted')`,
    )
    .get(account, name) as { id: number };
  return row.id;
}

export function approvedStarling(vault: Vault, { account, botId }: BotUse) {
  try {
    if (!vault.available || !vault.owns?.(account, botId)) return null;
    const review = vault.db
      .prepare(
        `SELECT usage,secretId, secretName, secretVersion, field, scopeAuditId
       FROM starling_credential_reviews WHERE account=? AND botId=? AND reviewedBy=account
       AND host=? AND usage IN (?,?) AND revokedAt IS NULL`,
      )
      .get(account, botId, STARLING_HOST, STARLING_USE, SAVED_USE) as Review | undefined;
    if (!review) return null;
    const row = vault.row(account, review.secretName);
    if (!row || row.id !== review.secretId || row.version !== review.secretVersion) return null;
    if (!vault.allows(account, row.name, botId)) return null;
    if (review.usage === SAVED_USE) {
      const scope = savedScope(row);
      return scope?.botIds.includes(botId) && scope.field === review.field ? { row, review } : null;
    }
    const use = JSON.parse(row.uses) as DeclaredUse;
    if (
      use.serverConnector !== STARLING_USE ||
      !Array.isArray(use.hosts) ||
      use.hosts.length !== 1 ||
      use.hosts[0] !== STARLING_HOST ||
      !Array.isArray(use.commands) ||
      use.commands.length !== 0 ||
      starlingScopeAuditId(vault, account, row.name) !== review.scopeAuditId ||
      !(JSON.parse(row.fields) as StoredFields).some(
        (field) => field.name === review.field && field.secret === true,
      )
    )
      return null;
    return { row, review };
  } catch {
    return null;
  }
}

export function starlingCredential(vault: Vault, principal: BotUse) {
  const permission = approvedStarling(vault, principal);
  if (!permission) return null;
  const { account, botId } = principal;
  const { row, review } = permission;
  try {
    const token = vault.value(row, review.field);
    if (!/^[A-Za-z0-9._~+/-]+=*$/.test(token) || token.trim() !== token) return null;
    vault.record(account, 'used', row.name, { botId, detail: STARLING_USE });
    vault.db.prepare('UPDATE vault_secrets SET lastUsed=? WHERE id=?').run(vault.now(), row.id);
    return {
      token,
      current: () => {
        const next = approvedStarling(vault, principal);
        return (
          next?.row.id === row.id &&
          next.row.version === row.version &&
          next.review.scopeAuditId === review.scopeAuditId
        );
      },
    };
  } catch {
    return null;
  }
}

export function connectStarling(vault: Vault, account: string, botId: string, token: string) {
  if (
    !vault.owns?.(account, botId) ||
    !/^[A-Za-z0-9._~+/-]+=*$/.test(token) ||
    token.trim() !== token
  )
    throw new Error('Choose one of your bots and enter a dedicated Starling read token.');
  const name = 'starling_server_read';
  vault.db.exec('BEGIN IMMEDIATE');
  try {
    if (
      vault.db
        .prepare(
          'SELECT 1 FROM starling_credential_reviews WHERE account=? AND usage=? AND revokedAt IS NULL',
        )
        .get(account, SAVED_USE)
    )
      throw Object.assign(new Error('Revoke saved Starling access before adding another key.'), {
        status: 409,
      });
    vault.db
      .prepare(
        'DELETE FROM starling_credential_reviews WHERE account=? AND usage=? AND revokedAt IS NOT NULL',
      )
      .run(account, SAVED_USE);
    const secret = vault.add(
      account,
      {
        name,
        label: 'Starling read access',
        purpose: 'Read accounts, balances and settled transactions.',
        botIds: [botId],
        knownBotIds: [botId],
        use: { hosts: [STARLING_HOST], commands: [] },
      },
      { value: token },
    );
    if (!secret) throw new Error('Could not save Starling access.');
    vault.db
      .prepare('UPDATE vault_secrets SET uses=? WHERE id=?')
      .run(
        JSON.stringify({ hosts: [STARLING_HOST], commands: [], serverConnector: STARLING_USE }),
        secret.id,
      );
    vault.db
      .prepare(`INSERT INTO starling_credential_reviews
      (account,botId,reviewedBy,secretId,secretName,secretVersion,field,host,usage,scopeAuditId)
      VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .run(
        account,
        botId,
        account,
        secret.id,
        name,
        vault.row(account, name)!.version,
        'value',
        STARLING_HOST,
        STARLING_USE,
        starlingScopeAuditId(vault, account, name),
      );
    vault.db.exec('COMMIT');
  } catch (error) {
    if (vault.db.isTransaction) vault.db.exec('ROLLBACK');
    throw error;
  }
}
