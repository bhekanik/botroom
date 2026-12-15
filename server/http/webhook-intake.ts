import type { IncomingMessage, ServerResponse } from 'node:http';

const WEBHOOK_ROUTE = /^\/api\/webhooks\/(wh_[a-f0-9]{32})$/;
const APPLE_HEALTH_ROUTE = /^\/api\/webhooks\/apple-health\/(brh_[A-Za-z0-9_-]{16,64})$/;
const COMPOSIO_ROUTE = '/api/webhooks/composio';
const MAX_WEBHOOK_BODY_BYTES = 262_144;
const MAX_APPLE_HEALTH_BODY_BYTES = 2 * 1024 * 1024;
const IP_LIMIT_PER_MIN = 120;
const TRIGGER_LIMIT_PER_MIN = 60;
const MAX_TRACKED_KEYS = 2000;

export type WebhookIntakeRunner = {
  intake(options: {
    triggerId: string;
    rawBody: Buffer;
    headers: Readonly<Record<string, string>>;
  }):
    | {
        accepted: true;
        httpStatus: 200 | 202;
        deliveryId: string;
        status: string;
        duplicate: boolean;
      }
    | { accepted: false; httpStatus: 401 | 404; reason: string };
  intakeComposio?(options: { rawBody: Buffer; headers: Readonly<Record<string, string>> }):
    | {
        accepted: true;
        httpStatus: 200 | 202;
        matched: number;
        deliveryIds: string[];
        duplicate: boolean;
      }
    | { accepted: false; httpStatus: 401 | 503; reason: string };
};

function normalizeHeaders(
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

type RateBucket = { until: number; count: number };

function consumeRate(
  buckets: Map<string, RateBucket>,
  key: string,
  limit: number,
  now: number,
): boolean {
  if (buckets.size >= MAX_TRACKED_KEYS) {
    for (const [k, v] of buckets) if (v.until <= now) buckets.delete(k);
  }
  const existing = buckets.get(key);
  if (!existing || existing.until <= now) {
    buckets.set(key, { until: now + 60_000, count: 1 });
    return true;
  }
  if (existing.count >= limit) return false;
  existing.count += 1;
  return true;
}

async function readRawBody(req: IncomingMessage, maxBytes: number): Promise<Buffer | null> {
  const contentLength = Number(req.headers['content-length']);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) return null;
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > maxBytes) return null;
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(payload));
}

export type AppleHealthWebhookIntake = {
  ingestWebhook(
    token: string,
    rawBody: Buffer,
  ):
    | {
        accepted: true;
        inserted: number;
        updated: number;
        recomputedDates: number;
        lastSyncAt: string;
      }
    | { accepted: false; httpStatus: 400 | 401; reason: string };
};

export function createWebhookIntakeHandler(options: {
  webhookRunner?: WebhookIntakeRunner | null;
  appleHealth?: AppleHealthWebhookIntake | null;
  now?: () => number;
}) {
  const ipBuckets = new Map<string, RateBucket>();
  const triggerBuckets = new Map<string, RateBucket>();
  const now = options.now ?? Date.now;

  return async (req: IncomingMessage, res: ServerResponse, pathname: string): Promise<boolean> => {
    if (!pathname.startsWith('/api/webhooks/')) return false;
    const appleHealthMatch = APPLE_HEALTH_ROUTE.exec(pathname);
    if (appleHealthMatch) {
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: 'Method not allowed.' });
        return true;
      }
      if (!options.appleHealth) {
        sendJson(res, 503, { error: 'Apple Health webhook ingest is unavailable.' });
        return true;
      }
      const currentNow = now();
      const ip = String(req.socket.remoteAddress || 'unknown');
      if (
        !consumeRate(ipBuckets, ip, IP_LIMIT_PER_MIN, currentNow) ||
        !consumeRate(
          triggerBuckets,
          `ah:${appleHealthMatch[1]!.slice(-8)}`,
          TRIGGER_LIMIT_PER_MIN,
          currentNow,
        )
      ) {
        sendJson(res, 429, { error: 'Too many webhook requests.' });
        return true;
      }
      const rawBody = await readRawBody(req, MAX_APPLE_HEALTH_BODY_BYTES);
      if (!rawBody) {
        sendJson(res, 413, { error: 'Apple Health payload exceeds 2 MiB limit.' });
        return true;
      }
      const outcome = options.appleHealth.ingestWebhook(appleHealthMatch[1]!, rawBody);
      if (!outcome.accepted) {
        sendJson(res, outcome.httpStatus, { error: outcome.reason });
        return true;
      }
      sendJson(res, 200, {
        ok: true,
        inserted: outcome.inserted,
        updated: outcome.updated,
        recomputedDates: outcome.recomputedDates,
        lastSyncAt: outcome.lastSyncAt,
      });
      return true;
    }
    const isComposio = pathname === COMPOSIO_ROUTE;
    const match = isComposio ? null : WEBHOOK_ROUTE.exec(pathname);
    if (!isComposio && !match) {
      sendJson(res, 404, { error: 'Webhook endpoint not found.' });
      return true;
    }
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Method not allowed.' });
      return true;
    }
    if (!options.webhookRunner) {
      sendJson(res, 503, { error: 'Webhook triggers are unavailable.' });
      return true;
    }
    const bucketKey = isComposio ? 'composio' : match![1]!;
    const currentNow = now();
    const ip = String(req.socket.remoteAddress || 'unknown');
    if (
      !consumeRate(ipBuckets, ip, IP_LIMIT_PER_MIN, currentNow) ||
      !consumeRate(
        triggerBuckets,
        bucketKey,
        isComposio ? IP_LIMIT_PER_MIN : TRIGGER_LIMIT_PER_MIN,
        currentNow,
      )
    ) {
      sendJson(res, 429, { error: 'Too many webhook requests.' });
      return true;
    }
    const rawBody = await readRawBody(req, MAX_WEBHOOK_BODY_BYTES);
    if (!rawBody) {
      sendJson(res, 413, { error: 'Webhook payload exceeds 256 KiB limit.' });
      return true;
    }
    const headers = normalizeHeaders(req.headers);
    if (isComposio) {
      if (!options.webhookRunner.intakeComposio) {
        sendJson(res, 503, { error: 'Composio triggers are unavailable.' });
        return true;
      }
      const outcome = options.webhookRunner.intakeComposio({ rawBody, headers });
      if (!outcome.accepted) {
        sendJson(res, outcome.httpStatus, { error: outcome.reason });
        return true;
      }
      sendJson(res, outcome.httpStatus, {
        ok: true,
        matched: outcome.matched,
        deliveryIds: outcome.deliveryIds,
        duplicate: outcome.duplicate,
      });
      return true;
    }
    const outcome = options.webhookRunner.intake({ triggerId: match![1]!, rawBody, headers });
    if (!outcome.accepted) {
      sendJson(res, outcome.httpStatus, { error: outcome.reason });
      return true;
    }
    sendJson(res, outcome.httpStatus, {
      ok: true,
      deliveryId: outcome.deliveryId,
      status: outcome.status,
      duplicate: outcome.duplicate,
    });
    return true;
  };
}
