import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Clock } from '../units.ts';
import { generateWebhookSecret } from './webhook-verify.ts';
import { claimWebhookBatch, recordWebhookDelivery } from './webhook-deliveries.ts';
import {
  WEBHOOK_LIMITS,
  hydrateWebhookTrigger,
  initializeWebhookTables,
  type AppTriggerCreateInput,
  type WebhookCreateInput,
  type WebhookDeliveryRow,
  type WebhookDeliveryStatus,
  type WebhookEditInput,
  type WebhookSecretVault,
  type WebhookSourceKind,
  type WebhookTrigger,
  type WebhookTriggerRow,
} from './webhook-schema.ts';

export { WEBHOOK_LIMITS };
export type {
  AppTriggerCreateInput,
  WebhookCreateInput,
  WebhookDeliveryRow,
  WebhookDeliveryStatus,
  WebhookEditInput,
  WebhookSecretVault,
  WebhookSourceKind,
  WebhookTrigger,
  WebhookTriggerRow,
};

const secretProvider = (triggerId: string) => `webhook_secret:${triggerId}`;
const fingerprintOf = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

export class WebhookStore {
  declare db: DatabaseSync;
  declare vault: WebhookSecretVault;
  declare now: Clock;
  constructor(db: DatabaseSync, vault: WebhookSecretVault, now: Clock = Date.now) {
    this.db = db;
    this.vault = vault;
    this.now = now;
    initializeWebhookTables(db);
  }

  get(triggerId: string): WebhookTrigger | null {
    const row = this.db.prepare('SELECT * FROM webhook_triggers WHERE id=?').get(triggerId) as
      | WebhookTriggerRow
      | undefined;
    return row ? hydrateWebhookTrigger(row) : null;
  }

  rawRow(triggerId: string): WebhookTriggerRow | null {
    return (
      (this.db.prepare('SELECT * FROM webhook_triggers WHERE id=?').get(triggerId) as
        | WebhookTriggerRow
        | undefined) ?? null
    );
  }

  listForBot(botId: string): WebhookTrigger[] {
    const rows = this.db
      .prepare('SELECT * FROM webhook_triggers WHERE botId=? ORDER BY created DESC')
      .all(botId) as WebhookTriggerRow[];
    return rows.map(hydrateWebhookTrigger);
  }

  listAll(): WebhookTrigger[] {
    const rows = this.db
      .prepare('SELECT * FROM webhook_triggers ORDER BY created DESC')
      .all() as WebhookTriggerRow[];
    return rows.map(hydrateWebhookTrigger);
  }

  secretOf(trigger: Pick<WebhookTrigger, 'id' | 'account'>): string | null {
    try {
      return this.vault.get(trigger.account, secretProvider(trigger.id));
    } catch {
      return null;
    }
  }

  createOnce(input: WebhookCreateInput): {
    trigger: WebhookTrigger;
    secret: string | null;
    replayed: boolean;
  } {
    const fp = fingerprintOf({
      botId: input.botId,
      chatId: input.chatId,
      account: input.account,
      label: input.label,
      prompt: input.prompt,
      authMode: input.authMode,
      headerName: input.headerName ?? null,
      filter: input.filter ?? null,
      debounceSeconds: input.debounceSeconds ?? 0,
      trustedSource: Boolean(input.trustedSource),
    });
    const existingReq = this.db
      .prepare('SELECT triggerId, fingerprint FROM webhook_requests WHERE requestId=?')
      .get(input.requestId) as { triggerId: string; fingerprint: string } | undefined;
    if (existingReq) {
      if (existingReq.fingerprint !== fp) throw new Error('idempotency_conflict');
      const found = this.get(existingReq.triggerId);
      if (!found) throw new Error('Webhook trigger no longer exists.');
      return { trigger: found, secret: null, replayed: true };
    }
    const total = (
      this.db.prepare('SELECT COUNT(*) AS n FROM webhook_triggers').get() as { n: number }
    ).n;
    if (total >= WEBHOOK_LIMITS.maxPerWorkspace)
      throw new Error(`At most ${WEBHOOK_LIMITS.maxPerWorkspace} webhook triggers are allowed.`);
    const id = `wh_${randomUUID().replace(/-/g, '')}`;
    const secret = generateWebhookSecret(input.authMode);
    const now = this.now();
    this.vault.set(input.account, secretProvider(id), secret);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          `INSERT INTO webhook_triggers (
            id, botId, chatId, account, label, prompt, authMode, headerName, filterJson,
            debounceSeconds, trustedSource, enabled, revision, testCaptureUntil, lastDeliveryAt,
            lastWakeAt, wakesJson, created, updated
          ) VALUES (?,?,?,?,?,?,?,?,?,?,?,1,1,NULL,NULL,NULL,'[]',?,?)`,
        )
        .run(
          id,
          input.botId,
          input.chatId,
          input.account,
          input.label.trim(),
          input.prompt.trim(),
          input.authMode,
          input.headerName?.trim() || null,
          input.filter ? JSON.stringify(input.filter) : null,
          Math.max(
            0,
            Math.min(WEBHOOK_LIMITS.maxDebounceSeconds, Math.floor(input.debounceSeconds ?? 0)),
          ),
          input.trustedSource ? 1 : 0,
          now,
          now,
        );
      this.db
        .prepare(
          'INSERT INTO webhook_requests (requestId, triggerId, fingerprint, created) VALUES (?,?,?,?)',
        )
        .run(input.requestId, id, fp, now);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      this.vault.remove(input.account, secretProvider(id));
      throw error;
    }
    return { trigger: this.get(id)!, secret, replayed: false };
  }

  createAppTriggerOnce(input: AppTriggerCreateInput): {
    trigger: WebhookTrigger;
    replayed: boolean;
  } {
    const fp = fingerprintOf({
      sourceKind: 'composio',
      botId: input.botId,
      chatId: input.chatId,
      account: input.account,
      label: input.label,
      prompt: input.prompt,
      composioSlug: input.composioSlug,
      composioConnectionId: input.composioConnectionId,
      composioConfig: input.composioConfig ?? null,
      filter: input.filter ?? null,
      debounceSeconds: input.debounceSeconds ?? 0,
    });
    const existingReq = this.db
      .prepare('SELECT triggerId, fingerprint FROM webhook_requests WHERE requestId=?')
      .get(input.requestId) as { triggerId: string; fingerprint: string } | undefined;
    if (existingReq) {
      if (existingReq.fingerprint !== fp) throw new Error('idempotency_conflict');
      const found = this.get(existingReq.triggerId);
      if (!found) throw new Error('Webhook trigger no longer exists.');
      return { trigger: found, replayed: true };
    }
    const total = (
      this.db.prepare('SELECT COUNT(*) AS n FROM webhook_triggers').get() as { n: number }
    ).n;
    if (total >= WEBHOOK_LIMITS.maxPerWorkspace)
      throw new Error(`At most ${WEBHOOK_LIMITS.maxPerWorkspace} webhook triggers are allowed.`);
    const id = `wh_${randomUUID().replace(/-/g, '')}`;
    const now = this.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(
          `INSERT INTO webhook_triggers (
            id, botId, chatId, account, label, prompt, authMode, headerName, filterJson,
            debounceSeconds, trustedSource, enabled, revision, testCaptureUntil, lastDeliveryAt,
            lastWakeAt, wakesJson, created, updated, sourceKind, composioSlug,
            composioConnectionId, composioRemoteAccountId, composioTriggerId, composioConfigJson
          ) VALUES (?,?,?,?,?,?,'standard_webhooks',NULL,?,?,0,1,1,NULL,NULL,NULL,'[]',?,?,'composio',?,?,?,?,?)`,
        )
        .run(
          id,
          input.botId,
          input.chatId,
          input.account,
          input.label.trim(),
          input.prompt.trim(),
          input.filter ? JSON.stringify(input.filter) : null,
          Math.max(
            0,
            Math.min(WEBHOOK_LIMITS.maxDebounceSeconds, Math.floor(input.debounceSeconds ?? 0)),
          ),
          now,
          now,
          input.composioSlug,
          input.composioConnectionId,
          input.composioRemoteAccountId,
          input.composioTriggerId,
          input.composioConfig ? JSON.stringify(input.composioConfig) : null,
        );
      this.db
        .prepare(
          'INSERT INTO webhook_requests (requestId, triggerId, fingerprint, created) VALUES (?,?,?,?)',
        )
        .run(input.requestId, id, fp, now);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
    return { trigger: this.get(id)!, replayed: false };
  }

  findByComposioEvent(input: {
    triggerId?: string | null;
    slug?: string | null;
    remoteAccountId?: string | null;
  }): WebhookTrigger[] {
    if (input.triggerId) {
      const byId = this.db
        .prepare(
          `SELECT * FROM webhook_triggers
           WHERE sourceKind='composio' AND enabled=1 AND composioTriggerId=?`,
        )
        .all(input.triggerId) as WebhookTriggerRow[];
      if (byId.length) return byId.map(hydrateWebhookTrigger);
    }
    if (input.slug && input.remoteAccountId) {
      const byConn = this.db
        .prepare(
          `SELECT * FROM webhook_triggers
           WHERE sourceKind='composio' AND enabled=1 AND composioSlug=? AND composioRemoteAccountId=?`,
        )
        .all(input.slug, input.remoteAccountId) as WebhookTriggerRow[];
      return byConn.map(hydrateWebhookTrigger);
    }
    return [];
  }

  edit(triggerId: string, patch: WebhookEditInput): WebhookTrigger {
    const current = this.get(triggerId);
    if (!current) throw new Error('not_found');
    if (patch.expectedRevision !== undefined && patch.expectedRevision !== current.revision)
      throw new Error('stale_revision');
    const nextAuthMode = patch.authMode ?? current.authMode;
    const nextHeaderName =
      patch.headerName !== undefined ? patch.headerName?.trim() || null : current.headerName;
    const nextFilter = patch.filter !== undefined ? patch.filter : current.filter;
    const nextDebounce =
      patch.debounceSeconds !== undefined
        ? Math.max(
            0,
            Math.min(WEBHOOK_LIMITS.maxDebounceSeconds, Math.floor(patch.debounceSeconds)),
          )
        : current.debounceSeconds;
    const nextTrusted =
      patch.trustedSource !== undefined ? patch.trustedSource : current.trustedSource;
    const now = this.now();
    this.db
      .prepare(
        `UPDATE webhook_triggers
         SET label=?, prompt=?, authMode=?, headerName=?, filterJson=?, debounceSeconds=?,
             trustedSource=?, revision=revision+1, updated=?
         WHERE id=?`,
      )
      .run(
        patch.label !== undefined ? patch.label.trim() : current.label,
        patch.prompt !== undefined ? patch.prompt.trim() : current.prompt,
        nextAuthMode,
        nextHeaderName,
        nextFilter ? JSON.stringify(nextFilter) : null,
        nextDebounce,
        nextTrusted ? 1 : 0,
        now,
        triggerId,
      );
    return this.get(triggerId)!;
  }

  setEnabled(triggerId: string, enabled: boolean): WebhookTrigger {
    const current = this.get(triggerId);
    if (!current) throw new Error('not_found');
    this.db
      .prepare('UPDATE webhook_triggers SET enabled=?, revision=revision+1, updated=? WHERE id=?')
      .run(enabled ? 1 : 0, this.now(), triggerId);
    return this.get(triggerId)!;
  }

  rotateSecret(triggerId: string): { trigger: WebhookTrigger; secret: string } {
    const current = this.get(triggerId);
    if (!current) throw new Error('not_found');
    const secret = generateWebhookSecret(current.authMode);
    this.vault.set(current.account, secretProvider(triggerId), secret);
    this.db
      .prepare('UPDATE webhook_triggers SET revision=revision+1, updated=? WHERE id=?')
      .run(this.now(), triggerId);
    return { trigger: this.get(triggerId)!, secret };
  }

  setTestCapture(triggerId: string, durationSeconds: number): WebhookTrigger {
    const current = this.get(triggerId);
    if (!current) throw new Error('not_found');
    const capped = Math.max(
      0,
      Math.min(WEBHOOK_LIMITS.maxTestCaptureSeconds, Math.floor(durationSeconds)),
    );
    const until = capped > 0 ? this.now() + capped * 1000 : null;
    this.db
      .prepare('UPDATE webhook_triggers SET testCaptureUntil=?, updated=? WHERE id=?')
      .run(until, this.now(), triggerId);
    return this.get(triggerId)!;
  }

  delete(triggerId: string): boolean {
    const current = this.get(triggerId);
    if (!current) return false;
    this.db.prepare('DELETE FROM webhook_deliveries WHERE triggerId=?').run(triggerId);
    this.db.prepare('DELETE FROM webhook_requests WHERE triggerId=?').run(triggerId);
    this.db.prepare('DELETE FROM webhook_trusted_tasks WHERE triggerId=?').run(triggerId);
    this.db.prepare('DELETE FROM webhook_triggers WHERE id=?').run(triggerId);
    this.vault.remove(current.account, secretProvider(triggerId));
    return true;
  }

  deleteForBot(botId: string): void {
    for (const trigger of this.listForBot(botId)) this.delete(trigger.id);
  }

  recordDelivery(input: {
    triggerId: string;
    deliveryKey: string;
    entityKey: string;
    status: 'accepted' | 'filtered' | 'test_captured';
    httpStatus: number;
    headers: Record<string, string>;
    payloadText: string;
    matchReason?: string | null;
    debounceSeconds: number;
  }): { delivery: WebhookDeliveryRow; duplicate: boolean } {
    return recordWebhookDelivery(this.db, this.now, input);
  }

  listDeliveries(triggerId: string, limit = 50): WebhookDeliveryRow[] {
    const capped = Math.max(1, Math.min(WEBHOOK_LIMITS.maxDeliveriesPerTrigger, Math.floor(limit)));
    return this.db
      .prepare(
        'SELECT * FROM webhook_deliveries WHERE triggerId=? ORDER BY receivedAt DESC LIMIT ?',
      )
      .all(triggerId, capped) as WebhookDeliveryRow[];
  }

  getDelivery(deliveryId: string): WebhookDeliveryRow | null {
    return (
      (this.db.prepare('SELECT * FROM webhook_deliveries WHERE id=?').get(deliveryId) as
        | WebhookDeliveryRow
        | undefined) ?? null
    );
  }

  dueAccepted(now = this.now(), limit = 10): WebhookDeliveryRow[] {
    return this.db
      .prepare(
        `SELECT * FROM webhook_deliveries
         WHERE status='accepted' AND processAfter <= ?
         ORDER BY receivedAt ASC LIMIT ?`,
      )
      .all(now, limit) as WebhookDeliveryRow[];
  }

  nextAcceptedAt(): number | null {
    const row = this.db
      .prepare(`SELECT MIN(processAfter) AS nextAt FROM webhook_deliveries WHERE status='accepted'`)
      .get() as { nextAt: number | null } | undefined;
    return row?.nextAt ?? null;
  }

  claimBatch(triggerId: string, entityKey: string, now = this.now()): WebhookDeliveryRow[] {
    return claimWebhookBatch(this.db, triggerId, entityKey, now);
  }

  settleDelivery(
    deliveryId: string,
    status: 'delivered' | 'quiet' | 'failed',
    details: { runId?: string | null; wakeId?: string | null; error?: string | null },
  ): void {
    this.db
      .prepare(
        `UPDATE webhook_deliveries
         SET status=?, runId=COALESCE(?, runId), wakeId=COALESCE(?, wakeId), error=?, processedAt=?
         WHERE id=?`,
      )
      .run(
        status,
        details.runId ?? null,
        details.wakeId ?? null,
        details.error ? details.error.slice(0, 800) : null,
        this.now(),
        deliveryId,
      );
  }

  mayWake(trigger: Pick<WebhookTrigger, 'botId'>, now = this.now()): boolean {
    const cutoff = now - 3_600_000;
    const rows = this.db
      .prepare('SELECT wakesJson FROM webhook_triggers WHERE botId=?')
      .all(trigger.botId) as { wakesJson: string }[];
    let count = 0;
    for (const row of rows) {
      try {
        const list = JSON.parse(row.wakesJson);
        if (Array.isArray(list)) {
          for (const ts of list) if (typeof ts === 'number' && ts >= cutoff) count++;
        }
      } catch {}
    }
    return count < WEBHOOK_LIMITS.wakesPerBotPerHour;
  }

  recordWake(triggerId: string, now = this.now()): void {
    const row = this.rawRow(triggerId);
    if (!row) return;
    const cutoff = now - 3_600_000;
    let list: number[] = [];
    try {
      const parsed = JSON.parse(row.wakesJson);
      if (Array.isArray(parsed))
        list = parsed.filter((ts) => typeof ts === 'number' && ts >= cutoff);
    } catch {}
    list.push(now);
    this.db
      .prepare('UPDATE webhook_triggers SET wakesJson=?, lastWakeAt=?, updated=? WHERE id=?')
      .run(JSON.stringify(list), now, now, triggerId);
  }

  recoverInterrupted(): void {
    this.db
      .prepare(
        `UPDATE webhook_deliveries
         SET status='failed', error='Botroom restarted while this webhook was running.', processedAt=?
         WHERE status='dispatched'`,
      )
      .run(this.now());
  }

  markTrustedTask(taskChatId: string, triggerId: string, deliveryChatId: string): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO webhook_trusted_tasks (taskChatId, triggerId, deliveryChatId, created)
         VALUES (?,?,?,?)`,
      )
      .run(taskChatId, triggerId, deliveryChatId, this.now());
  }

  trustedTask(taskChatId: string): { triggerId: string; deliveryChatId: string } | null {
    const row = this.db
      .prepare('SELECT triggerId, deliveryChatId FROM webhook_trusted_tasks WHERE taskChatId=?')
      .get(taskChatId) as { triggerId: string; deliveryChatId: string } | undefined;
    return row ?? null;
  }
}
