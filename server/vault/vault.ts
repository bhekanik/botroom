import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { deriveDataKey, open } from './provider-keys.ts';
import { redactionVariants } from '../trust/index.ts';
import type {
  AuditContext,
  VaultAuditRow,
  SecretRow,
  SecretView,
  SecretIdentity,
  SecretField,
  SubmittedValues,
  SecretSave,
  StoredFields,
  SecretAdd,
  SecretUpdate,
  DeclaredUse,
  BotUse,
  Redactor,
  RetiredRow,
} from './vault-types.ts';
import { vaultView } from './vault-secret-view.ts';
import {
  ALL_BOTS,
  NAME,
  validateFields,
  validateUse,
  scopeOf,
  missing,
  secretRefs,
  aad,
} from './vault-secret-fields.ts';
import { vaultValue, vaultWriteValues, vaultRetire, vaultPurge } from './vault-encrypted-values.ts';
import { vaultCleanValues, vaultCleanBots, vaultCleanAll } from './vault-submitted-values.ts';
import { decideSecretEvent } from './vault-secret-state.ts';
import { vaultResolve, vaultFillValue } from './vault-secret-use.ts';
import {
  starlingCredential,
  ensureStarlingReviewSchema,
  connectStarling,
} from './starling-credential.ts';
import { OneTimeSecrets } from './one-time-secrets.ts';
export {
  ALL_BOTS,
  FIELD,
  MAX_VALUE,
  MIN_SECRET,
  NAME,
  redactDeep,
  secretRefs,
  substitute,
  validateFields,
  validateUse,
} from './vault-secret-fields.ts';
export { VAULT_SECRET_TRANSITIONS } from './vault-secret-state.ts';
export type {
  DeclaredUse,
  DeclaredUseInput,
  Redactor,
  SecretField,
  SecretRef,
  SecretRow,
  SecretView,
  VaultAuditRow,
} from './vault-types.ts';

const SALT = Buffer.from('botroom vault', 'utf8');

const CONTEXT = Buffer.from('botroom/vault/v1 aes-256-gcm', 'utf8');

export class Vault {
  declare db: DatabaseSync;
  declare now: () => number;
  declare owns: ((account: string, botId: string) => boolean) | null;
  declare dataKey: Buffer | null;
  declare oneTime: OneTimeSecrets;
  constructor(db: DatabaseSync, secret: unknown, { now = Date.now }: { now?: () => number } = {}) {
    this.db = db;
    this.now = now;
    this.owns = null;
    this.dataKey = secret ? deriveDataKey(secret, { salt: SALT, context: CONTEXT }) : null;
    this.oneTime = new OneTimeSecrets({ now });
    db.exec(`CREATE TABLE IF NOT EXISTS vault_secrets (
      id TEXT PRIMARY KEY, account TEXT NOT NULL, name TEXT NOT NULL, label TEXT NOT NULL, purpose TEXT NOT NULL,
      fields TEXT NOT NULL, uses TEXT NOT NULL, bots TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
      created INTEGER NOT NULL, updated INTEGER NOT NULL, lastUsed INTEGER, UNIQUE(account, name));
    CREATE TABLE IF NOT EXISTS vault_values (
      secretId TEXT NOT NULL, field TEXT NOT NULL, iv BLOB NOT NULL, ciphertext BLOB NOT NULL, tag BLOB NOT NULL, PRIMARY KEY(secretId, field));
    CREATE TABLE IF NOT EXISTS vault_retired (
      id TEXT PRIMARY KEY, account TEXT NOT NULL, secretId TEXT NOT NULL, name TEXT NOT NULL, field TEXT NOT NULL, secret INTEGER NOT NULL,
      iv BLOB NOT NULL, ciphertext BLOB NOT NULL, tag BLOB NOT NULL, until INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS vault_audit (
      id INTEGER PRIMARY KEY, created INTEGER NOT NULL, account TEXT NOT NULL, event TEXT NOT NULL, name TEXT NOT NULL,
      botId TEXT, chatId TEXT, jobId TEXT, detail TEXT NOT NULL DEFAULT '')`);
    ensureStarlingReviewSchema(db);
  }
  connectStarling(account: string, botId: string, token: string) {
    connectStarling(this, account, botId, token);
  }
  get available() {
    return this.dataKey !== null;
  }
  get retention(): 'until_removed' {
    return 'until_removed';
  }

  record(
    account: string,
    event: string,
    name: string,
    { botId = null, chatId = null, jobId = null, detail = '' }: AuditContext = {},
  ) {
    this.db
      .prepare(
        'INSERT INTO vault_audit(created,account,event,name,botId,chatId,jobId,detail) VALUES (?,?,?,?,?,?,?,?)',
      )
      .run(this.now(), account, event, name, botId, chatId, jobId, detail.slice(0, 300));
  }
  audit(account: string, limit = 100) {
    return this.db
      .prepare(
        'SELECT id,created,event,name,botId,chatId,jobId,detail FROM vault_audit WHERE account=? ORDER BY id DESC LIMIT ?',
      )
      .all(account, limit) as VaultAuditRow[];
  }

  view(row: SecretRow, input1: { check?: boolean } = {}): SecretView {
    return vaultView(this, row, input1);
  }
  row(account: string, name: unknown) {
    return typeof name === 'string'
      ? (this.db
          .prepare('SELECT * FROM vault_secrets WHERE account=? AND name=?')
          .get(account, name) as SecretRow | undefined)
      : undefined;
  }
  list(account: string, options?: { check?: boolean }) {
    return (
      this.db
        .prepare('SELECT * FROM vault_secrets WHERE account=? ORDER BY name')
        .all(account) as SecretRow[]
    ).map((row) => this.view(row, options));
  }
  get(account: string, name: unknown) {
    const row = this.row(account, name);
    return row ? this.view(row) : null;
  }
  #allows(row: SecretRow, account: string, botId: unknown) {
    if (typeof botId !== 'string' || botId === ALL_BOTS) return false;
    if (this.owns && !this.owns(account, botId)) return false;
    const bots = JSON.parse(row.bots) as string[];
    return bots.includes(botId) || (bots.includes(ALL_BOTS) && !!this.owns);
  }
  #allowsLegacy(row: SecretRow, account: string, botId: unknown) {
    return (
      this.#allows(row, account, botId) && !Object.hasOwn(JSON.parse(row.uses), 'serverConnector')
    );
  }
  allows(account: string, name: unknown, botId: unknown) {
    const row = this.row(account, name);
    return !!row && this.#allows(row, account, botId);
  }
  #deletedFor(account: string, name: string, botId: unknown) {
    if (typeof botId !== 'string') return null;
    const last = this.db
      .prepare(
        'SELECT id,created,event FROM vault_audit WHERE account=? AND name=? ORDER BY id DESC LIMIT 1',
      )
      .get(account, name) as Pick<VaultAuditRow, 'id' | 'created' | 'event'> | undefined;
    if (last?.event !== 'deleted') return null;
    const mine = this.db
      .prepare('SELECT 1 FROM vault_audit WHERE account=? AND name=? AND botId=? AND id<? LIMIT 1')
      .get(account, name, botId, last.id);
    return mine ? last.created : null;
  }
  listFor(account: string, botId: unknown) {
    return (
      this.db
        .prepare('SELECT * FROM vault_secrets WHERE account=? ORDER BY name')
        .all(account) as SecretRow[]
    )
      .filter((row) => this.#allowsLegacy(row, account, botId))
      .map((row) => {
        const { id: _id, ...s } = this.view(row);
        return s;
      });
  }
  value(row: SecretIdentity, field: string) {
    return vaultValue(this, row, field);
  }
  #writeValues(row: SecretIdentity, fields: SecretField[], values: Record<string, string>) {
    return vaultWriteValues(this, row, fields, values);
  }
  #retire(row: SecretRow, secretFields: boolean) {
    return vaultRetire(this, row, secretFields);
  }
  #purge() {
    return vaultPurge(this);
  }
  #cleanValues(fields: SecretField[], values: SubmittedValues) {
    return vaultCleanValues(fields, values);
  }
  save(
    account: string,
    { name, label, purpose, fields, use, botId }: SecretSave,
    values: SubmittedValues,
    { chatId = null }: { chatId?: string | null } = {},
  ) {
    if (!this.dataKey)
      throw new Error(
        'The vault needs the server secret (BETTER_AUTH_SECRET), so nothing was saved.',
      );
    if (typeof name !== 'string' || !NAME.test(name))
      throw new Error('A secret name is lowercase letters, digits and underscores.');
    const own = !this.db.isTransaction;
    if (own) this.db.exec('BEGIN IMMEDIATE');
    try {
      this.#purge();
      let row = this.row(account, name);
      const created = !row;
      if (row) {
        const existing = JSON.parse(row.fields) as StoredFields;
        const clean = this.#cleanValues(existing, values);
        this.#retire(row, true);
        this.#writeValues(row, existing, clean);
        const bots = JSON.parse(row.bots) as string[];
        if (botId && !bots.includes(botId)) bots.push(botId);
        this.db
          .prepare('UPDATE vault_secrets SET version=version+1,updated=?,bots=? WHERE id=?')
          .run(this.now(), JSON.stringify(bots), row.id);
      } else {
        const defs = validateFields(fields, label);
        const clean = this.#cleanValues(defs, values);
        row = { id: randomUUID(), account, name, fields: JSON.stringify(defs) } as SecretRow;
        this.db
          .prepare(
            'INSERT INTO vault_secrets(id,account,name,label,purpose,fields,uses,bots,created,updated) VALUES (?,?,?,?,?,?,?,?,?,?)',
          )
          .run(
            row.id,
            account,
            name,
            String(label ?? name).slice(0, 80),
            String(purpose ?? '').slice(0, 300),
            row.fields,
            JSON.stringify(validateUse(use)),
            JSON.stringify(botId ? [botId] : []),
            this.now(),
            this.now(),
          );
        this.#writeValues(row, defs, clean);
      }
      this.record(account, created ? 'saved' : 'replaced', name, { botId, chatId });
      if (own) this.db.exec('COMMIT');
      return this.get(account, name);
    } catch (error) {
      if (own && this.db.isTransaction) this.db.exec('ROLLBACK');
      throw error;
    }
  }
  #cleanBots(botIds: unknown, knownBotIds: readonly string[] | null | undefined): string[] {
    return vaultCleanBots(botIds, knownBotIds);
  }
  #cleanAll(allBots: unknown) {
    return vaultCleanAll(allBots);
  }
  add(
    account: string,
    { name, label, purpose, fields, use, botIds, allBots, knownBotIds }: SecretAdd,
    values: SubmittedValues,
  ) {
    if (!this.dataKey)
      throw new Error(
        'The vault needs the server secret (BETTER_AUTH_SECRET), so nothing was saved.',
      );
    if (typeof name !== 'string' || !NAME.test(name))
      throw new Error(
        'A secret name starts with a lowercase letter and has only lowercase letters, digits and underscores.',
      );
    if (typeof label !== 'string' || !label.trim() || label.length > 80)
      throw new Error('Give the secret a label of up to 80 characters.');
    if (purpose != null && (typeof purpose !== 'string' || purpose.length > 300))
      throw new Error('What it’s for is up to 300 characters.');
    const bots = [
      ...(allBots != null && this.#cleanAll(allBots) ? [ALL_BOTS] : []),
      ...(botIds == null ? [] : this.#cleanBots(botIds, knownBotIds)),
    ];
    const defs = validateFields(fields, label.trim());
    const cleanUse = validateUse(use);
    const own = !this.db.isTransaction;
    if (own) this.db.exec('BEGIN IMMEDIATE');
    try {
      if (decideSecretEvent(!!this.row(account, name), 'add').disposition === 'refused')
        throw new Error(
          `You already have a secret named “${name}”. Choose another name, or use Replace on that one.`,
        );
      this.save(
        account,
        { name, label: label.trim(), purpose: (purpose ?? '').trim(), fields: defs, use: cleanUse },
        values,
      );
      if (bots.length)
        this.db
          .prepare('UPDATE vault_secrets SET bots=? WHERE account=? AND name=?')
          .run(JSON.stringify(bots), account, name);
      if (own) this.db.exec('COMMIT');
      return this.get(account, name);
    } catch (error) {
      if (own && this.db.isTransaction) this.db.exec('ROLLBACK');
      throw error;
    }
  }
  replace(account: string, name: unknown, values: SubmittedValues) {
    const row = this.row(account, name);
    if (decideSecretEvent(!!row, 'replace').disposition === 'refused')
      throw new Error('Secret not found.');
    return this.save(account, { name }, values);
  }
  allowBot(
    account: string,
    name: string,
    botId: string,
    { chatId = null }: { chatId?: string | null } = {},
  ) {
    const row = this.row(account, name);
    if (decideSecretEvent(!!row, 'allow').disposition === 'refused')
      throw new Error('Secret not found.');
    const bots = JSON.parse(row!.bots) as string[];
    if (!bots.includes(botId)) {
      bots.push(botId);
      this.db
        .prepare('UPDATE vault_secrets SET bots=?,updated=? WHERE id=?')
        .run(JSON.stringify(bots), this.now(), row!.id);
      this.record(account, 'scope_changed', name, { botId, chatId, detail: 'allowed' });
    }
    return this.get(account, name);
  }
  update(account: string, name: string, { botIds, allBots, use, knownBotIds }: SecretUpdate) {
    const row = this.row(account, name);
    if (decideSecretEvent(!!row, 'update').disposition === 'refused')
      throw new Error('Secret not found.');
    const before = scopeOf(row!);
    const chosen = botIds === undefined ? before.botIds : this.#cleanBots(botIds, knownBotIds);
    const all = allBots === undefined ? before.allBots : this.#cleanAll(allBots);
    const bots = [...(all ? [ALL_BOTS] : []), ...chosen];
    const declared = JSON.parse(row!.uses) as DeclaredUse;
    if (Object.hasOwn(declared, 'serverConnector') && use !== undefined)
      throw new Error('Change connector credential use through its owner review.');
    const uses = use === undefined ? declared : validateUse(use);
    this.db
      .prepare('UPDATE vault_secrets SET bots=?,uses=?,updated=? WHERE id=?')
      .run(JSON.stringify(bots), JSON.stringify(uses), this.now(), row!.id);
    if (
      before.allBots !== all ||
      JSON.stringify(before.botIds.slice().sort()) !== JSON.stringify(chosen.slice().sort())
    )
      this.record(account, 'scope_changed', name, {
        detail: all
          ? 'All your bots allowed, including new ones'
          : `${chosen.length} bot${chosen.length === 1 ? '' : 's'} allowed`,
      });
    if (row!.uses !== JSON.stringify(uses))
      this.record(account, 'use_changed', name, {
        detail: `hosts: ${uses.hosts.join(', ') || 'none'}; commands: ${uses.commands.join(', ') || 'none'}`,
      });
    return this.get(account, name);
  }
  remove(account: string, name: string) {
    const row = this.row(account, name);
    if (decideSecretEvent(!!row, 'remove').disposition === 'ignored') return false;
    const own = !this.db.isTransaction;
    if (own) this.db.exec('BEGIN IMMEDIATE');
    try {
      this.#retire(row!, true);
      this.db.prepare('DELETE FROM starling_credential_reviews WHERE secretId=?').run(row!.id);
      this.db.prepare('DELETE FROM vault_values WHERE secretId=?').run(row!.id);
      this.db.prepare('DELETE FROM vault_secrets WHERE id=?').run(row!.id);
      this.record(account, 'deleted', name);
      if (own) this.db.exec('COMMIT');
      return true;
    } catch (error) {
      if (own && this.db.isTransaction) this.db.exec('ROLLBACK');
      throw error;
    }
  }

  scoped(name: string, { account, botId }: BotUse) {
    const ephemeral = this.oneTime.scoped(name, { account, botId });
    if (ephemeral) return ephemeral;
    const row = this.row(account, name);
    if (!row || !this.#allowsLegacy(row, account, botId))
      throw missing(name, row ? null : this.#deletedFor(account, name, botId));
    return row;
  }
  check(command: string, { account, botId }: BotUse) {
    const refs = secretRefs(command);
    const rows = new Map<string, SecretRow>();
    for (const ref of refs) {
      const row = this.row(account, ref.name);
      if (!row || !this.#allowsLegacy(row, account, botId))
        throw missing(ref.name, row ? null : this.#deletedFor(account, ref.name, botId));
      const fields = JSON.parse(row.fields) as StoredFields;
      const field = ref.field ?? (fields.length === 1 ? fields[0].name : null);
      if (!field)
        throw new Error(
          `“${ref.name}” has several fields (${fields.map((f) => f.name).join(', ')}). Write {{secret:${ref.name}.${fields[0].name}}}.`,
        );
      if (!fields.some((f) => f.name === field))
        throw new Error(`“${ref.name}” has no field “${field}”.`);
      rows.set(ref.name, row);
    }
    return { refs, rows };
  }
  resolve(
    command: string,
    input1: BotUse & {
      chatId?: string | null;
      jobId?: string | null;
      hosts?: readonly unknown[] | null;
    },
  ) {
    return vaultResolve(this, command, input1);
  }
  fillValue(
    name: string,
    input1: BotUse & {
      chatId?: string | null;
      jobId?: string | null;
      host?: string | null;
      field?: string | null;
    },
  ) {
    return vaultFillValue(this, name, input1);
  }
  withStarlingCredential<T>(
    principal: BotUse,
    use: (token: string, current: () => boolean) => T,
  ): T | null {
    const grant = starlingCredential(this, principal);
    return grant === null ? null : use(grant.token, grant.current);
  }
  redactor(account: string): Redactor | null {
    const pairs: [string, string][] = [...this.oneTime.redactionPairs(account)];
    if (this.dataKey) {
      this.#purge();
      for (const row of this.db
        .prepare('SELECT * FROM vault_secrets WHERE account=?')
        .all(account) as SecretRow[]) {
        for (const f of JSON.parse(row.fields) as StoredFields)
          if (f.secret) {
            try {
              pairs.push([row.name, this.value(row, f.name)]);
            } catch {}
          }
      }
      for (const r of this.db
        .prepare('SELECT * FROM vault_retired WHERE account=? AND secret=1')
        .all(account) as RetiredRow[]) {
        try {
          pairs.push([
            r.name,
            open({
              dataKey: this.dataKey,
              associatedData: aad(r.account, r.secretId, r.name, r.field),
              iv: r.iv,
              ciphertext: r.ciphertext,
              tag: r.tag,
            }),
          ]);
        } catch {}
      }
    }
    if (!pairs.length) return null;
    const variants = pairs
      .flatMap(([name, value]) => redactionVariants(value).map((v): [string, string] => [name, v]))
      .sort((a, b) => b[1].length - a[1].length);
    const text = (input: string) => {
      let out = input;
      for (const [name, v] of variants)
        if (out.includes(v)) out = out.split(v).join(`[redacted: ${name}]`);
      return out;
    };
    text.trimTail = (input: string) => {
      let out = text(input);
      for (const [, v] of variants)
        for (let n = Math.min(v.length - 1, 200); n >= 6; n--)
          if (out.endsWith(v.slice(0, n))) {
            out = out.slice(0, -n);
            break;
          }
      return out;
    };
    return text;
  }
  leaks(account: string, text: string) {
    const redact = this.redactor(account);
    return !!redact && redact(text) !== text;
  }
}
