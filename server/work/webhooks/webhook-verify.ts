import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const WEBHOOK_AUTH_MODES = Object.freeze([
  'standard_webhooks',
  'github',
  'stripe',
  'linear',
  'hmac_sha256',
  'shared_secret',
] as const);

export type WebhookAuthMode = (typeof WEBHOOK_AUTH_MODES)[number];

export type WebhookVerifyResult =
  | { ok: true; deliveryKey: string; timestamp?: number }
  | { ok: false; reason: string };

const TIMESTAMP_TOLERANCE_SEC = 300;
const LINEAR_TOLERANCE_MS = 300_000;
const REDACTED_HEADERS = new Set([
  'authorization',
  'cookie',
  'set-cookie',
  'x-webhook-secret',
  'x-api-key',
  'x-hub-signature',
  'x-hub-signature-256',
  'stripe-signature',
  'linear-signature',
  'webhook-signature',
  'x-webhook-signature',
]);

export function generateWebhookSecret(authMode: WebhookAuthMode): string {
  if (authMode === 'standard_webhooks') return `whsec_${randomBytes(32).toString('base64')}`;
  return `whk_${randomBytes(32).toString('base64url')}`;
}

export function normalizeHeaders(
  headers: Readonly<Record<string, string | string[] | undefined>>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    if (typeof value === 'string') out[lower] = value;
    else if (Array.isArray(value) && value.length) out[lower] = value.join(', ');
  }
  return out;
}

export function redactHeaders(
  headers: Readonly<Record<string, string>>,
  extraSecretHeader?: string | null,
): Record<string, string> {
  const extra = extraSecretHeader?.trim().toLowerCase() || '';
  const out: Record<string, string> = {};
  let count = 0;
  for (const [key, value] of Object.entries(headers)) {
    if (count >= 40) break;
    count++;
    const lower = key.toLowerCase();
    if (
      REDACTED_HEADERS.has(lower) ||
      (extra && lower === extra) ||
      lower.includes('secret') ||
      lower.includes('token') ||
      lower.includes('signature')
    ) {
      out[lower] = '[redacted]';
    } else {
      out[lower] = value.slice(0, 500);
    }
  }
  return out;
}

function safeEqualBytes(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

function safeEqualText(a: string, b: string): boolean {
  return safeEqualBytes(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function fallbackDeliveryKey(rawBody: Buffer, headers: Readonly<Record<string, string>>): string {
  const explicit =
    headers['webhook-id'] ||
    headers['x-github-delivery'] ||
    headers['x-request-id'] ||
    headers['x-delivery-id'] ||
    headers['idempotency-key'] ||
    '';
  if (explicit.trim()) return `hdr:${explicit.trim().slice(0, 180)}`;
  const hash = createHash('sha256').update(rawBody).digest('hex').slice(0, 32);
  return `sha256:${hash}`;
}

function parseTimestampSeconds(raw: string | undefined): number | null {
  if (!raw || !/^\d{9,13}$/.test(raw.trim())) return null;
  const num = Number(raw.trim());
  if (!Number.isFinite(num)) return null;
  return num > 1_000_000_000_000 ? Math.floor(num / 1000) : Math.floor(num);
}

function withinTolerance(
  timestampSec: number,
  nowMs: number,
  toleranceSec = TIMESTAMP_TOLERANCE_SEC,
): boolean {
  const nowSec = Math.floor(nowMs / 1000);
  return Math.abs(nowSec - timestampSec) <= toleranceSec;
}

function standardWebhookKey(secret: string): Buffer {
  if (secret.startsWith('whsec_')) return Buffer.from(secret.slice(6), 'base64');
  return Buffer.from(secret, 'utf8');
}

function verifyStandardWebhooks(
  rawBody: Buffer,
  headers: Readonly<Record<string, string>>,
  secret: string,
  nowMs: number,
): WebhookVerifyResult {
  const id = headers['webhook-id']?.trim();
  const tsRaw = headers['webhook-timestamp']?.trim();
  const sigHeader = headers['webhook-signature']?.trim();
  if (!id || !tsRaw || !sigHeader) return { ok: false, reason: 'missing_standard_headers' };
  const ts = parseTimestampSeconds(tsRaw);
  if (ts === null || !withinTolerance(ts, nowMs))
    return { ok: false, reason: 'timestamp_out_of_range' };
  const key = standardWebhookKey(secret);
  const signed = Buffer.concat([Buffer.from(`${id}.${tsRaw}.`, 'utf8'), rawBody]);
  const expected = createHmac('sha256', key).update(signed).digest();
  const parts = sigHeader.split(/\s+/).filter(Boolean);
  for (const part of parts) {
    const comma = part.indexOf(',');
    if (comma <= 0) continue;
    const version = part.slice(0, comma);
    const sig = part.slice(comma + 1);
    if (version !== 'v1' || !sig) continue;
    const candidate = Buffer.from(sig, 'base64');
    if (safeEqualBytes(candidate, expected)) {
      return { ok: true, deliveryKey: `sw:${id.slice(0, 180)}`, timestamp: ts * 1000 };
    }
  }
  return { ok: false, reason: 'invalid_signature' };
}

function verifyGitHub(
  rawBody: Buffer,
  headers: Readonly<Record<string, string>>,
  secret: string,
): WebhookVerifyResult {
  const sig = headers['x-hub-signature-256']?.trim() || '';
  if (!sig.startsWith('sha256=')) return { ok: false, reason: 'missing_github_signature' };
  const hex = sig.slice(7);
  if (!/^[a-f0-9]{64}$/i.test(hex)) return { ok: false, reason: 'invalid_signature' };
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  const candidate = Buffer.from(hex, 'hex');
  if (!safeEqualBytes(candidate, expected)) return { ok: false, reason: 'invalid_signature' };
  const delivery = headers['x-github-delivery']?.trim();
  return {
    ok: true,
    deliveryKey: delivery ? `gh:${delivery.slice(0, 180)}` : fallbackDeliveryKey(rawBody, headers),
  };
}

function verifyStripe(
  rawBody: Buffer,
  headers: Readonly<Record<string, string>>,
  secret: string,
  nowMs: number,
  parsedJson: unknown,
): WebhookVerifyResult {
  const header = headers['stripe-signature']?.trim() || '';
  if (!header) return { ok: false, reason: 'missing_stripe_signature' };
  let tsRaw = '';
  const signatures: string[] = [];
  for (const segment of header.split(',')) {
    const eq = segment.indexOf('=');
    if (eq <= 0) continue;
    const k = segment.slice(0, eq).trim();
    const v = segment.slice(eq + 1).trim();
    if (k === 't') tsRaw = v;
    else if (k === 'v1' && /^[a-f0-9]{64}$/i.test(v)) signatures.push(v);
  }
  const ts = parseTimestampSeconds(tsRaw);
  if (ts === null || !withinTolerance(ts, nowMs))
    return { ok: false, reason: 'timestamp_out_of_range' };
  const signed = Buffer.concat([Buffer.from(`${tsRaw}.`, 'utf8'), rawBody]);
  const expected = createHmac('sha256', secret).update(signed).digest();
  if (!signatures.some((hex) => safeEqualBytes(Buffer.from(hex, 'hex'), expected)))
    return { ok: false, reason: 'invalid_signature' };
  const eventId =
    parsedJson &&
    typeof parsedJson === 'object' &&
    typeof (parsedJson as { id?: unknown }).id === 'string'
      ? (parsedJson as { id: string }).id
      : '';
  return {
    ok: true,
    deliveryKey: eventId
      ? `stripe:${eventId.slice(0, 180)}`
      : fallbackDeliveryKey(rawBody, headers),
    timestamp: ts * 1000,
  };
}

function verifyLinear(
  rawBody: Buffer,
  headers: Readonly<Record<string, string>>,
  secret: string,
  nowMs: number,
  parsedJson: unknown,
): WebhookVerifyResult {
  const hex = headers['linear-signature']?.trim() || '';
  if (!/^[a-f0-9]{64}$/i.test(hex)) return { ok: false, reason: 'missing_linear_signature' };
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  if (!safeEqualBytes(Buffer.from(hex, 'hex'), expected))
    return { ok: false, reason: 'invalid_signature' };
  const obj =
    parsedJson && typeof parsedJson === 'object' ? (parsedJson as Record<string, unknown>) : null;
  if (obj && typeof obj.webhookTimestamp === 'number' && Number.isFinite(obj.webhookTimestamp)) {
    if (Math.abs(nowMs - obj.webhookTimestamp) > LINEAR_TOLERANCE_MS)
      return { ok: false, reason: 'timestamp_out_of_range' };
  }
  const delivery = headers['linear-delivery']?.trim();
  const key = delivery
    ? `linear:${delivery.slice(0, 180)}`
    : obj && typeof obj.webhookId === 'string' && typeof obj.webhookTimestamp === 'number'
      ? `linear:${obj.webhookId}:${obj.webhookTimestamp}`
      : fallbackDeliveryKey(rawBody, headers);
  return { ok: true, deliveryKey: key };
}

function verifyCustomHmac(
  rawBody: Buffer,
  headers: Readonly<Record<string, string>>,
  secret: string,
  headerName: string | null | undefined,
  nowMs: number,
): WebhookVerifyResult {
  const name = (headerName?.trim() || 'x-webhook-signature').toLowerCase();
  const rawSig = headers[name]?.trim() || '';
  if (!rawSig) return { ok: false, reason: 'missing_signature' };
  const tsHeader = headers['x-webhook-timestamp']?.trim();
  let signed = rawBody;
  let timestamp: number | undefined;
  if (tsHeader) {
    const ts = parseTimestampSeconds(tsHeader);
    if (ts === null || !withinTolerance(ts, nowMs))
      return { ok: false, reason: 'timestamp_out_of_range' };
    timestamp = ts * 1000;
    signed = Buffer.concat([Buffer.from(`${tsHeader}.`, 'utf8'), rawBody]);
  }
  const expected = createHmac('sha256', secret).update(signed).digest();
  const stripped = rawSig.startsWith('sha256=') ? rawSig.slice(7) : rawSig;
  const candidate = /^[a-f0-9]{64}$/i.test(stripped)
    ? Buffer.from(stripped, 'hex')
    : Buffer.from(stripped, 'base64');
  if (!safeEqualBytes(candidate, expected)) return { ok: false, reason: 'invalid_signature' };
  return { ok: true, deliveryKey: fallbackDeliveryKey(rawBody, headers), timestamp };
}

function verifySharedSecret(
  rawBody: Buffer,
  headers: Readonly<Record<string, string>>,
  secret: string,
  headerName: string | null | undefined,
): WebhookVerifyResult {
  const customName = headerName?.trim().toLowerCase() || 'x-webhook-secret';
  const authHeader = headers['authorization']?.trim() || '';
  const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  const customValue = headers[customName]?.trim() || '';
  const candidate = customValue || bearer;
  if (!candidate) return { ok: false, reason: 'missing_secret' };
  if (!safeEqualText(candidate, secret)) return { ok: false, reason: 'invalid_secret' };
  return { ok: true, deliveryKey: fallbackDeliveryKey(rawBody, headers) };
}

export function verifyWebhookRequest(options: {
  authMode: WebhookAuthMode;
  secret: string;
  headerName?: string | null;
  rawBody: Buffer;
  headers: Readonly<Record<string, string>>;
  parsedJson?: unknown;
  nowMs?: number;
}): WebhookVerifyResult {
  const {
    authMode,
    secret,
    headerName,
    rawBody,
    headers,
    parsedJson,
    nowMs = Date.now(),
  } = options;
  if (!secret) return { ok: false, reason: 'secret_unavailable' };
  switch (authMode) {
    case 'standard_webhooks':
      return verifyStandardWebhooks(rawBody, headers, secret, nowMs);
    case 'github':
      return verifyGitHub(rawBody, headers, secret);
    case 'stripe':
      return verifyStripe(rawBody, headers, secret, nowMs, parsedJson);
    case 'linear':
      return verifyLinear(rawBody, headers, secret, nowMs, parsedJson);
    case 'hmac_sha256':
      return verifyCustomHmac(rawBody, headers, secret, headerName, nowMs);
    case 'shared_secret':
      return verifySharedSecret(rawBody, headers, secret, headerName);
  }
}
