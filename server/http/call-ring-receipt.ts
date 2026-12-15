import type { IncomingMessage, ServerResponse } from 'node:http';

const RECEIPT_ROUTE = /^\/api\/calls\/([0-9a-f-]{36})\/ring-receipt$/i;
const MAX_BODY_BYTES = 2048;
const LIMIT_PER_MIN = 120;

export type RingReceiptCalls = {
  receiveRingReceipt(
    callId: string,
    input: {
      ringReceipt: string;
      status: 'rang' | 'callkit_refused' | 'signed_out';
      error?: string;
    },
  ): { ok: true; status: string } | { ok: false; httpStatus: 401 | 404 };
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

export function createCallRingReceiptHandler({
  calls,
  now = Date.now,
}: {
  calls: RingReceiptCalls | null;
  now?: () => number;
}) {
  const buckets = new Map<string, { until: number; count: number }>();
  return async (req: IncomingMessage, res: ServerResponse, pathname: string): Promise<boolean> => {
    const match = RECEIPT_ROUTE.exec(pathname);
    if (!match) return false;
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Method not allowed.' });
      return true;
    }
    if (!calls) {
      sendJson(res, 503, { error: 'Calls are unavailable.' });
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
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      sendJson(res, 400, { error: 'Invalid JSON.' });
      return true;
    }
    const ringReceipt = typeof parsed.ringReceipt === 'string' ? parsed.ringReceipt : '';
    const status = parsed.status;
    if (
      !ringReceipt ||
      (status !== 'rang' && status !== 'callkit_refused' && status !== 'signed_out')
    ) {
      sendJson(res, 400, { error: 'Expected ringReceipt and valid status.' });
      return true;
    }
    const error = typeof parsed.error === 'string' ? parsed.error : undefined;
    const outcome = calls.receiveRingReceipt(match[1]!, { ringReceipt, status, error });
    if (!outcome.ok) {
      sendJson(res, outcome.httpStatus, { error: 'Invalid ring receipt.' });
      return true;
    }
    sendJson(res, 200, { ok: true, status: outcome.status });
    return true;
  };
}
