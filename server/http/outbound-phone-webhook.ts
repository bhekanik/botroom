import type { IncomingMessage, ServerResponse } from 'node:http';

const AGENTPHONE_WEBHOOK_ROUTE = '/api/phone/webhooks/agentphone';
const VAPI_WEBHOOK_ROUTE = '/api/phone/webhooks/vapi';
const MAX_BODY_BYTES = 262_144;
const LIMIT_PER_MIN = 120;

export type OutboundPhoneWebhookTarget = {
  handleAgentPhoneWebhook(
    rawBody: string,
    signatureHeader: string | undefined,
  ): { accepted: boolean; callId: string | null };
  handleVapiWebhook?(
    rawBody: string,
    secretHeader: string | undefined,
  ): { accepted: boolean; callId: string | null };
};

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(payload));
}

async function readBody(req: IncomingMessage): Promise<string | null> {
  const length = Number(req.headers['content-length']);
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) return null;
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.byteLength;
    if (total > MAX_BODY_BYTES) return null;
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function createOutboundPhoneWebhookHandler({
  outboundPhone,
  now = Date.now,
}: {
  outboundPhone: OutboundPhoneWebhookTarget | null;
  now?: () => number;
}) {
  const buckets = new Map<string, { until: number; count: number }>();
  return async (req: IncomingMessage, res: ServerResponse, pathname: string): Promise<boolean> => {
    const isAgentPhone = pathname === AGENTPHONE_WEBHOOK_ROUTE;
    const isVapi = pathname === VAPI_WEBHOOK_ROUTE;
    if (!isAgentPhone && !isVapi) return false;
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Method not allowed.' });
      return true;
    }
    if (!outboundPhone) {
      sendJson(res, 503, { error: 'Outbound phone calling is unavailable.' });
      return true;
    }
    const ip = req.socket.remoteAddress ?? 'unknown';
    const current = now();
    const bucket = buckets.get(ip);
    if (!bucket || bucket.until <= current) {
      buckets.set(ip, { until: current + 60_000, count: 1 });
    } else if (bucket.count >= LIMIT_PER_MIN) {
      sendJson(res, 429, { error: 'Too many requests.' });
      return true;
    } else {
      bucket.count += 1;
    }
    const raw = await readBody(req);
    if (raw === null) {
      sendJson(res, 413, { error: 'Body too large.' });
      return true;
    }
    if (isVapi) {
      const secretHeader =
        typeof req.headers['x-vapi-secret'] === 'string' ? req.headers['x-vapi-secret'] : undefined;
      const result = outboundPhone.handleVapiWebhook
        ? outboundPhone.handleVapiWebhook(raw, secretHeader)
        : { accepted: false, callId: null };
      sendJson(res, result.accepted ? 200 : 202, result);
      return true;
    }
    const sigHeader =
      (typeof req.headers['x-agentphone-signature'] === 'string' &&
        req.headers['x-agentphone-signature']) ||
      (typeof req.headers['x-webhook-signature'] === 'string' &&
        req.headers['x-webhook-signature']) ||
      undefined;
    const result = outboundPhone.handleAgentPhoneWebhook(raw, sigHeader);
    sendJson(res, result.accepted ? 200 : 202, result);
    return true;
  };
}
