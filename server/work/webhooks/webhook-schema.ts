import type { DatabaseSync } from 'node:sqlite';
import type { WebhookFilter } from './webhook-filter.ts';
import type { WebhookAuthMode } from './webhook-verify.ts';

export const WEBHOOK_LIMITS = Object.freeze({
  maxPerWorkspace: 100,
  maxBodyBytes: 262_144,
  maxDeliveriesPerTrigger: 200,
  maxDebounceSeconds: 300,
  wakesPerBotPerHour: 12,
  maxTestCaptureSeconds: 900,
  maxStoredPayloadChars: 65_536,
});

export type WebhookSourceKind = 'webhook' | 'composio';

export type WebhookTriggerRow = {
  id: string;
  botId: string;
  chatId: string;
  account: string;
  label: string;
  prompt: string;
  authMode: WebhookAuthMode;
  headerName: string | null;
  filterJson: string | null;
  debounceSeconds: number;
  trustedSource: number;
  enabled: number;
  revision: number;
  testCaptureUntil: number | null;
  lastDeliveryAt: number | null;
  lastWakeAt: number | null;
  wakesJson: string;
  created: number;
  updated: number;
  sourceKind?: string | null;
  composioSlug?: string | null;
  composioConnectionId?: string | null;
  composioRemoteAccountId?: string | null;
  composioTriggerId?: string | null;
  composioConfigJson?: string | null;
};

export type WebhookTrigger = Omit<
  WebhookTriggerRow,
  'filterJson' | 'trustedSource' | 'enabled' | 'wakesJson' | 'sourceKind' | 'composioConfigJson'
> & {
  sourceKind: WebhookSourceKind;
  composioSlug: string | null;
  composioConnectionId: string | null;
  composioRemoteAccountId: string | null;
  composioTriggerId: string | null;
  composioConfig: Record<string, unknown> | null;
  filter: WebhookFilter | null;
  trustedSource: boolean;
  enabled: boolean;
};

export type WebhookDeliveryStatus =
  | 'accepted'
  | 'filtered'
  | 'debounced'
  | 'dispatched'
  | 'delivered'
  | 'quiet'
  | 'failed'
  | 'test_captured';

export type WebhookDeliveryRow = {
  id: string;
  triggerId: string;
  deliveryKey: string;
  entityKey: string;
  status: WebhookDeliveryStatus;
  httpStatus: number;
  headersJson: string;
  payloadPreview: string;
  payloadJson: string;
  matchReason: string | null;
  runId: string | null;
  wakeId: string | null;
  error: string | null;
  receivedAt: number;
  processAfter: number;
  processedAt: number | null;
};

export type WebhookSecretVault = {
  set(account: string, provider: string, key: string): unknown;
  get(account: string, provider: string): string | null;
  remove(account: string, provider: string): unknown;
};

export type WebhookCreateInput = {
  botId: string;
  chatId: string;
  account: string;
  label: string;
  prompt: string;
  authMode: WebhookAuthMode;
  headerName?: string | null;
  filter?: WebhookFilter | null;
  debounceSeconds?: number;
  trustedSource?: boolean;
  requestId: string;
};

export type AppTriggerCreateInput = {
  botId: string;
  chatId: string;
  account: string;
  label: string;
  prompt: string;
  composioSlug: string;
  composioConnectionId: string;
  composioRemoteAccountId: string;
  composioTriggerId: string;
  composioConfig?: Record<string, unknown> | null;
  filter?: WebhookFilter | null;
  debounceSeconds?: number;
  requestId: string;
};

export type WebhookEditInput = {
  label?: string;
  prompt?: string;
  authMode?: WebhookAuthMode;
  headerName?: string | null;
  filter?: WebhookFilter | null;
  debounceSeconds?: number;
  trustedSource?: boolean;
  expectedRevision?: number;
};

export function parseWebhookFilter(raw: string | null): WebhookFilter | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as WebhookFilter) : null;
  } catch {
    return null;
  }
}

function parseConfig(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function hydrateWebhookTrigger(row: WebhookTriggerRow): WebhookTrigger {
  return {
    id: row.id,
    botId: row.botId,
    chatId: row.chatId,
    account: row.account,
    label: row.label,
    prompt: row.prompt,
    authMode: row.authMode,
    headerName: row.headerName,
    sourceKind: row.sourceKind === 'composio' ? 'composio' : 'webhook',
    composioSlug: row.composioSlug ?? null,
    composioConnectionId: row.composioConnectionId ?? null,
    composioRemoteAccountId: row.composioRemoteAccountId ?? null,
    composioTriggerId: row.composioTriggerId ?? null,
    composioConfig: parseConfig(row.composioConfigJson),
    filter: parseWebhookFilter(row.filterJson),
    debounceSeconds: row.debounceSeconds,
    trustedSource: row.trustedSource === 1,
    enabled: row.enabled === 1,
    revision: row.revision,
    testCaptureUntil: row.testCaptureUntil,
    lastDeliveryAt: row.lastDeliveryAt,
    lastWakeAt: row.lastWakeAt,
    created: row.created,
    updated: row.updated,
  };
}

export function initializeWebhookTables(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS webhook_triggers (
    id TEXT PRIMARY KEY,
    botId TEXT NOT NULL,
    chatId TEXT NOT NULL,
    account TEXT NOT NULL,
    label TEXT NOT NULL,
    prompt TEXT NOT NULL,
    authMode TEXT NOT NULL,
    headerName TEXT,
    filterJson TEXT,
    debounceSeconds INTEGER NOT NULL DEFAULT 0,
    trustedSource INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1,
    revision INTEGER NOT NULL DEFAULT 1,
    testCaptureUntil INTEGER,
    lastDeliveryAt INTEGER,
    lastWakeAt INTEGER,
    wakesJson TEXT NOT NULL DEFAULT '[]',
    created INTEGER NOT NULL,
    updated INTEGER NOT NULL
  )`);
  db.exec(
    `CREATE INDEX IF NOT EXISTS webhook_triggers_bot ON webhook_triggers(botId, created DESC)`,
  );
  const existingCols = new Set(
    (db.prepare('PRAGMA table_info(webhook_triggers)').all() as { name: string }[]).map(
      (col) => col.name,
    ),
  );
  const additions: [string, string][] = [
    ['sourceKind', "TEXT NOT NULL DEFAULT 'webhook'"],
    ['composioSlug', 'TEXT'],
    ['composioConnectionId', 'TEXT'],
    ['composioRemoteAccountId', 'TEXT'],
    ['composioTriggerId', 'TEXT'],
    ['composioConfigJson', 'TEXT'],
  ];
  for (const [name, ddl] of additions) {
    if (!existingCols.has(name)) {
      db.exec(`ALTER TABLE webhook_triggers ADD COLUMN ${name} ${ddl}`);
    }
  }
  db.exec(
    `CREATE INDEX IF NOT EXISTS webhook_triggers_composio ON webhook_triggers(sourceKind, composioTriggerId, composioSlug)`,
  );
  db.exec(`CREATE TABLE IF NOT EXISTS webhook_requests (
    requestId TEXT PRIMARY KEY,
    triggerId TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    created INTEGER NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS webhook_deliveries (
    id TEXT PRIMARY KEY,
    triggerId TEXT NOT NULL,
    deliveryKey TEXT NOT NULL,
    entityKey TEXT NOT NULL DEFAULT 'default',
    status TEXT NOT NULL,
    httpStatus INTEGER NOT NULL,
    headersJson TEXT NOT NULL,
    payloadPreview TEXT NOT NULL,
    payloadJson TEXT NOT NULL,
    matchReason TEXT,
    runId TEXT,
    wakeId TEXT,
    error TEXT,
    receivedAt INTEGER NOT NULL,
    processAfter INTEGER NOT NULL,
    processedAt INTEGER,
    UNIQUE(triggerId, deliveryKey)
  )`);
  db.exec(
    `CREATE INDEX IF NOT EXISTS webhook_deliveries_trigger ON webhook_deliveries(triggerId, receivedAt DESC)`,
  );
  db.exec(
    `CREATE INDEX IF NOT EXISTS webhook_deliveries_pending ON webhook_deliveries(status, processAfter)`,
  );
  db.exec(`CREATE TABLE IF NOT EXISTS webhook_trusted_tasks (
    taskChatId TEXT PRIMARY KEY,
    triggerId TEXT NOT NULL,
    deliveryChatId TEXT NOT NULL,
    created INTEGER NOT NULL
  )`);
}
