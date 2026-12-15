import { randomUUID, createHash } from 'node:crypto';
import { required } from '../access/index.ts';
import type { DatabaseSync } from 'node:sqlite';
import { NAME, validateUse } from './vault.ts';
import type { DeclaredUse, Vault } from './vault.ts';
import { vaultCleanValues } from './vault-submitted-values.ts';
import {
  assertPlainObject,
  validateAutoFill,
  validateHowTo,
  validateRequestFields,
  validateRetention,
} from './credential-autofill-plan.ts';
import type {
  ActiveRun,
  AlreadyAvailable,
  CredentialAnswer,
  CredentialAutoFillPlan,
  CredentialAutoFillResult,
  CredentialRequestEvent,
  CredentialRequestInput,
  CredentialRequestStatus,
  CredentialRequestView,
  RequestChat,
  RequestContinuations,
  RequestPayload,
  RequestPolicy,
  RequestPrivacy,
  RequestRow,
  RequestStore,
} from './credential-autofill-plan.ts';

export { validateHowTo, validateRequestFields } from './credential-autofill-plan.ts';
export type {
  ActiveRun,
  CredentialAutoFill,
  CredentialAutoFillPlan,
  CredentialAutoFillResult,
  CredentialAutoFillStep,
  CredentialRequestInput,
  CredentialRequestView,
  CredentialRetention,
} from './credential-autofill-plan.ts';

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const notFound = () => new Error('Credential request not found.');

export const CREDENTIAL_REQUEST_TRANSITIONS: Readonly<
  Record<
    CredentialRequestStatus,
    Readonly<Partial<Record<CredentialRequestEvent, CredentialRequestStatus>>>
  >
> = Object.freeze({
  pending: Object.freeze({
    save: 'saved',
    allow: 'saved',
    cancel: 'cancelled',
    stop: 'cancelled',
    invalidate: 'cancelled',
  }),
  saved: Object.freeze({}),
  cancelled: Object.freeze({}),
  expired: Object.freeze({}),
});
function credentialRequestNext(
  status: string,
  event: CredentialRequestEvent,
): CredentialRequestStatus | null {
  const row = Object.hasOwn(CREDENTIAL_REQUEST_TRANSITIONS, status)
    ? CREDENTIAL_REQUEST_TRANSITIONS[status as CredentialRequestStatus]
    : null;
  return row && Object.hasOwn(row, event) ? (row[event] as CredentialRequestStatus) : null;
}
const credentialRequestOpen = (status: string) => credentialRequestNext(status, 'stop') !== null;
export const credentialRequestReleasable = (status: string) => status === 'saved';
function credentialAnswerEvent(kind: string, action: unknown) {
  if (action === 'cancel') return 'cancel';
  if (action === 'allow' && kind === 'grant') return 'allow';
  if (action === 'save' && (kind === 'new' || kind === 'grant')) return 'save';
  return null;
}

export class CredentialRequests {
  declare privacy: RequestPrivacy | null | undefined;
  declare store: RequestStore;
  declare db: DatabaseSync;
  declare vault: Vault;
  declare policy: RequestPolicy | null | undefined;
  declare continuations?: RequestContinuations | null;
  declare autoFillPending: Set<string>;
  constructor(
    store: RequestStore,
    vault: Vault,
    { policy, privacy }: { policy?: RequestPolicy | null; privacy?: RequestPrivacy | null } = {},
  ) {
    this.privacy = privacy;
    this.store = store;
    this.db = store.db;
    this.vault = vault;
    this.policy = policy;
    this.autoFillPending = new Set();
    this.db.exec(`CREATE TABLE IF NOT EXISTS credential_requests (
      id TEXT PRIMARY KEY, chatId TEXT NOT NULL, requestKey TEXT UNIQUE NOT NULL, fingerprint TEXT NOT NULL,
      runId TEXT NOT NULL, rootRunId TEXT NOT NULL, deadline INTEGER NOT NULL, account TEXT NOT NULL, botId TEXT NOT NULL,
      kind TEXT NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', actionId TEXT, autoFillResult TEXT, created INTEGER NOT NULL)`);
    const columns = this.db.prepare('PRAGMA table_info(credential_requests)').all() as {
      name: string;
    }[];
    if (!columns.some((col) => col.name === 'autoFillResult')) {
      this.db.exec('ALTER TABLE credential_requests ADD COLUMN autoFillResult TEXT');
    }
  }
  authorize(chat: RequestChat) {
    if (
      this.policy?.decide({ action: 'inspect', resource: 'request_credential' }, [
        ...chat.lineage,
        chat.botId,
      ]).decision !== 'allow'
    )
      throw new Error('Credential requests are blocked by current policy.');
  }
  request(
    input: CredentialRequestInput,
    chatId: string,
    taskId: unknown,
    run: ActiveRun | null | undefined,
    account: string,
  ): AlreadyAvailable | CredentialRequestView {
    assertPlainObject(input, [
      'name',
      'label',
      'purpose',
      'fields',
      'use',
      'howTo',
      'retention',
      'autoFill',
    ]);
    const chat = this.store.chat(chatId);
    if (!run || run.chatId !== chatId || run.deadline <= Date.now())
      throw new Error('An active original request is required.');
    if (
      this.privacy &&
      (!this.privacy.canSeeChat(account, chatId) || !this.privacy.ownsBot(account, chat.botId))
    )
      throw new Error(
        'Only this bot’s owner can give it a credential. Ask them to add it from their own conversation.',
      );
    const retention = validateRetention(input.retention);
    if (retention !== 'one_time' && !this.vault.available)
      throw new Error(
        'The vault isn’t set up on this server (it needs BETTER_AUTH_SECRET), so credentials can’t be saved.',
      );
    if (typeof input.name !== 'string' || !NAME.test(input.name))
      throw new Error(
        'A secret name is lowercase letters, digits and underscores, like gmail_app_password.',
      );
    const label = required(input.label, 'Label', 80),
      purpose = required(input.purpose, 'Purpose', 300);
    const requestKey = `${chatId}:${required(taskId, 'Tool task', 200)}`;
    const existing = retention === 'one_time' ? null : this.vault.get(account, input.name);
    if (existing?.use.serverConnector)
      throw new Error('This token is reserved for the Starling connector.');
    const fields = existing ? existing.fields : validateRequestFields(input.fields, label);
    const use = validateUse(input.use);
    const howTo = validateHowTo(input.howTo);
    const autoFill = validateAutoFill(input.autoFill, fields, existing ? existing.use : use);
    if (!existing && !use.hosts.length && !use.commands.length)
      throw new Error(
        'Declare where the credential will be used: use.hosts (like imap.gmail.com) or use.commands (like mxr).',
      );
    if (existing && this.vault.allows(account, existing.name, chat.botId))
      return {
        status: 'already_available',
        name: existing.name,
        fields: existing.fields.map((f) => f.name),
        notice: `${existing.name} is already in the vault and you may use it as {{secret:${existing.name}}}.`,
      };
    const kind = existing ? 'grant' : 'new';
    const payload = JSON.stringify({
      name: input.name,
      label,
      purpose,
      fields,
      use,
      ...(howTo ? { howTo } : {}),
      ...(retention !== 'until_removed' ? { retention } : {}),
      ...(autoFill ? { autoFill } : {}),
    });
    const fingerprint = hash({
      chatId,
      payload,
      kind,
      runId: run.id,
      rootRunId: run.rootRunId,
      deadline: run.deadline,
      account,
    });
    const prior = this.db
      .prepare('SELECT id,fingerprint FROM credential_requests WHERE requestKey=?')
      .get(requestKey) as Pick<RequestRow, 'id' | 'fingerprint'> | undefined;
    if (prior) {
      if (prior.fingerprint !== fingerprint)
        throw new Error('Changed credential input cannot replay an existing request.');
      return this.view(this.row(prior.id)!);
    }
    this.authorize(chat);
    for (const row of this.db
      .prepare("SELECT * FROM credential_requests WHERE chatId=? AND status='pending'")
      .all(chatId) as RequestRow[])
      this.settle(row);
    if (
      (
        this.db
          .prepare(
            "SELECT COUNT(*) AS n FROM credential_requests WHERE chatId=? AND status='pending'",
          )
          .get(chatId) as { n: number }
      ).n >= 3
    )
      throw new Error('Wait for the pending credential requests to be answered first.');
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO credential_requests(id,chatId,requestKey,fingerprint,runId,rootRunId,deadline,account,botId,kind,payload,created) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        id,
        chatId,
        requestKey,
        fingerprint,
        run.id,
        run.rootRunId,
        run.deadline,
        account,
        chat.botId,
        kind,
        payload,
        Date.now(),
      );
    this.vault.record(account, 'requested', input.name, {
      botId: chat.botId,
      chatId,
      detail: purpose,
    });
    return this.view(this.row(id)!);
  }
  row(id: unknown) {
    return typeof id === 'string'
      ? (this.db.prepare('SELECT * FROM credential_requests WHERE id=?').get(id) as
          | RequestRow
          | undefined)
      : undefined;
  }
  settle(row: RequestRow): RequestRow {
    if (!credentialRequestOpen(row.status)) return row;
    let invalid = null;
    const original = this.db.prepare('SELECT status FROM runs WHERE id=?').get(row.runId) as
      | { status: string }
      | undefined;
    if (!original || original.status === 'cancelled') invalid = true;
    else {
      try {
        this.authorize(this.store.chat(row.chatId));
      } catch {
        invalid = true;
      }
    }
    if (invalid) {
      const status = credentialRequestNext(row.status, 'invalidate') as CredentialRequestStatus;
      this.db
        .prepare("UPDATE credential_requests SET status=? WHERE id=? AND status='pending'")
        .run(status, row.id);
      this.continuations?.cancelExternal('credential', row.id);
      return { ...row, status };
    }
    return row;
  }
  view(raw: RequestRow): CredentialRequestView {
    const row = this.settle(raw);
    const delivery = this.continuations
      ? (
          this.db
            .prepare(
              "SELECT status FROM action_continuations WHERE kind='credential' AND referenceId=?",
            )
            .get(row.id) as { status: string } | undefined
        )?.status
      : null;
    const {
      fields,
      label,
      purpose,
      use: asked,
      name,
      howTo = null,
      retention = this.vault.retention,
      autoFill = null,
    } = JSON.parse(row.payload) as RequestPayload;
    const secret = row.kind === 'grant' ? this.vault.row(row.account, name) : null;
    const use = secret ? (JSON.parse(secret.uses) as DeclaredUse) : asked;
    return {
      id: row.id,
      chatId: row.chatId,
      botId: row.botId,
      kind: row.kind,
      status: row.status,
      name,
      label,
      purpose,
      fields,
      use,
      howTo,
      retention,
      ...(autoFill ? { autoFillArmed: true } : {}),
      fingerprint: row.fingerprint,
      created: row.created,
      deadline: null,
      delivery,
    };
  }
  list(chatId: string, account: string): CredentialRequestView[] {
    if (!chatId) return [];
    this.store.chat(chatId);
    if (this.privacy && !this.privacy.canSeeChat(account, chatId)) return [];
    return (
      this.db
        .prepare(
          "SELECT * FROM credential_requests WHERE chatId=? AND account=? ORDER BY (status='pending') DESC,created DESC,rowid DESC LIMIT 50",
        )
        .all(chatId, account) as RequestRow[]
    ).map((row) => this.view(row));
  }
  accountOf(id: unknown) {
    return this.row(id)?.account ?? null;
  }
  answer({ id, chatId, fingerprint, actionId, action, values }: CredentialAnswer, account: string) {
    if (typeof actionId !== 'string' || !actionId || actionId.length > 160)
      throw new Error('Provide a bounded action ID.');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const raw = this.row(id);
      if (
        !raw ||
        raw.account !== account ||
        raw.chatId !== chatId ||
        (this.privacy && !this.privacy.canSeeChat(account, chatId))
      )
        throw notFound();
      if (!credentialRequestOpen(raw.status) && raw.actionId === actionId) {
        this.db.exec('COMMIT');
        return this.view(raw);
      }
      const row = this.settle(raw);
      if (row.fingerprint !== fingerprint || !credentialRequestOpen(row.status))
        throw new Error('This credential request is stale, expired, stopped or already answered.');
      const parsed = JSON.parse(row.payload) as RequestPayload;
      const { name, retention = 'until_removed', autoFill = null } = parsed;
      const event = credentialAnswerEvent(row.kind, action);
      if (!event) throw new Error('Unknown credential action.');
      const status = credentialRequestNext(row.status, event);
      if (event === 'allow') {
        if (!this.vault.get(account, name))
          throw new Error('That secret no longer exists. Ask the bot again.');
        this.vault.allowBot(account, name, row.botId, { chatId });
      } else if (event === 'save' && retention === 'one_time') {
        const cleanFields = parsed.fields.map(({ hint: _hint, ...field }) => field);
        const cleanValues = vaultCleanValues(cleanFields, values);
        this.vault.oneTime.put({
          requestId: row.id,
          account,
          botId: row.botId,
          name,
          fields: cleanFields,
          uses: parsed.use,
          values: cleanValues,
        });
        this.vault.record(account, 'one_time_received', name, {
          botId: row.botId,
          chatId,
          detail: 'One-time input held in memory only and not saved to vault.',
        });
      } else if (event === 'save' && row.kind === 'new') {
        const { name: saved, label, purpose, fields, use } = parsed;
        this.vault.save(
          account,
          {
            name: saved,
            label,
            purpose,
            fields: fields.map(({ hint: _hint, ...field }) => field),
            use,
            botId: row.botId,
          },
          values,
          { chatId },
        );
      } else if (event === 'save') {
        this.vault.save(account, { name, botId: row.botId }, values, { chatId });
      }
      this.db
        .prepare('UPDATE credential_requests SET status=?,actionId=? WHERE id=?')
        .run(status, actionId, id);
      if (event === 'cancel') {
        this.vault.oneTime.clearRequest(id);
        this.continuations?.cancelExternal('credential', id);
      } else if (autoFill && (event === 'save' || event === 'allow')) {
        this.autoFillPending.add(id);
      }
      this.db.exec('COMMIT');
      return this.view(this.row(id)!);
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK');
      throw error;
    }
  }
  isAutoFilling(id: string): boolean {
    return this.autoFillPending.has(id);
  }
  autoFillPlan(id: string): CredentialAutoFillPlan | null {
    const row = this.row(id);
    if (!row || row.status !== 'saved') return null;
    const parsed = JSON.parse(row.payload) as RequestPayload;
    if (!parsed.autoFill) return null;
    const secret = row.kind === 'grant' ? this.vault.row(row.account, parsed.name) : null;
    const use = secret ? (JSON.parse(secret.uses) as DeclaredUse) : parsed.use;
    return {
      id: row.id,
      chatId: row.chatId,
      account: row.account,
      botId: row.botId,
      name: parsed.name,
      retention: parsed.retention ?? 'until_removed',
      use,
      autoFill: parsed.autoFill,
    };
  }
  finishAutoFill(id: string, result: CredentialAutoFillResult | null): void {
    try {
      if (result) {
        this.db
          .prepare('UPDATE credential_requests SET autoFillResult=? WHERE id=?')
          .run(JSON.stringify(result), id);
      }
    } finally {
      this.autoFillPending.delete(id);
      this.vault.oneTime.clearRequest(id);
    }
  }
  release(id: string, chatId: string) {
    const row = this.row(id);
    if (!row || row.chatId !== chatId || !credentialRequestReleasable(row.status))
      throw new Error('Credential answer is no longer eligible for the original task.');
    const { name, fields, retention = 'until_removed' } = JSON.parse(row.payload) as RequestPayload;
    let autoFill: CredentialAutoFillResult | undefined;
    if (typeof row.autoFillResult === 'string' && row.autoFillResult) {
      try {
        autoFill = JSON.parse(row.autoFillResult) as CredentialAutoFillResult;
      } catch {}
    }
    return {
      requestId: id,
      name,
      status: retention === 'one_time' ? 'submitted_once' : 'saved',
      retention,
      fields: fields.map((f) => f.name),
      reference: `{{secret:${name}}}`,
      ...(autoFill ? { autoFill } : {}),
    };
  }
  cancelChat(chatId: string) {
    this.db
      .prepare("UPDATE credential_requests SET status=? WHERE chatId=? AND status='pending'")
      .run(credentialRequestNext('pending', 'stop'), chatId);
  }
}
