import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

function equal(candidate: string, expected: string) {
  const a = Buffer.from(candidate),
    b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
export function authorized(req: IncomingMessage, token: string) {
  if (!token) return true;
  return equal((req.headers.authorization || '').replace(/^Bearer /, ''), token);
}
export async function body(req: IncomingMessage, limit = 65536): Promise<unknown> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > limit) throw new Error('Request too large.');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw new Error('Request body must be JSON.');
  }
}
