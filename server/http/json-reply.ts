import type { ServerResponse } from 'node:http';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

type HeaderValue = string | string[] | undefined;

const COMPRESS_FROM = 1024;
const QUALITY = /^q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/i;
const CODING = /^[!#$%&'*+\-.^_`|~0-9a-z]+$/i;
const trimOws = (value: string) => value.replace(/^[ \t]+|[ \t]+$/g, '');

type Negotiation = { encoding: 'br' | 'gzip' | null; identityAllowed: boolean };

function negotiateEncoding(header: HeaderValue): Negotiation {
  const raw = Array.isArray(header) ? header.join(',') : (header ?? '');
  const qualities = new Map<string, number>();
  for (const part of raw.split(',')) {
    const [name, ...params] = part.split(';');
    const coding = trimOws(name ?? '').toLowerCase();
    if (!coding || !CODING.test(coding)) continue;
    let weight = 1;
    if (params.length > 0) {
      if (params.length > 1) continue;
      const parsed = QUALITY.exec(trimOws(params[0]!))?.[1];
      if (parsed === undefined) continue;
      weight = Number(parsed);
    }
    qualities.set(coding, weight);
  }
  const wildcard = qualities.get('*') ?? 0;
  const br = qualities.get('br') ?? wildcard;
  const gzip = qualities.get('gzip') ?? wildcard;
  const identity = qualities.get('identity') ?? (qualities.has('*') ? wildcard : 1);
  const encoding = br > 0 && br >= gzip ? 'br' : gzip > 0 ? 'gzip' : null;
  return { encoding, identityAllowed: identity > 0 };
}

export function isAcceptableEncoding(header: HeaderValue): boolean {
  const { encoding, identityAllowed } = negotiateEncoding(header);
  return Boolean(encoding || identityAllowed);
}

export function rejectEncoding(res: ServerResponse) {
  res.writeHead(406, {
    'Cache-Control': 'no-store',
    Vary: 'Accept-Encoding',
    'Content-Length': 0,
  });
  res.end();
}

const pack = (bytes: Buffer, encoding: 'br' | 'gzip') =>
  encoding === 'br'
    ? brotliCompressSync(bytes, {
        params: {
          [constants.BROTLI_PARAM_QUALITY]: 4,
          [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length,
        },
      })
    : gzipSync(bytes, { level: 1 });
export function send(res: ServerResponse, status: number, body: unknown) {
  const json = Buffer.from(JSON.stringify(body));
  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    Vary: 'Accept-Encoding',
  };
  const { encoding, identityAllowed } = negotiateEncoding(res.req?.headers['accept-encoding']);
  if (!encoding && !identityAllowed) {
    res.writeHead(406, {
      'Cache-Control': 'no-store',
      Vary: 'Accept-Encoding',
      'Content-Length': 0,
    });
    return res.end();
  }
  if (encoding && (json.length >= COMPRESS_FROM || !identityAllowed)) {
    const packed = pack(json, encoding);
    res.writeHead(status, {
      ...headers,
      'Content-Encoding': encoding,
      'Content-Length': packed.length,
    });
    return res.end(packed);
  }
  res.writeHead(status, { ...headers, 'Content-Length': json.length });
  res.end(json);
}
export async function gzipped(response: Response, acceptEncoding: HeaderValue) {
  if (
    response.headers.has('content-disposition') ||
    !response.headers.get('content-type')?.includes('application/json') ||
    response.headers.has('content-encoding')
  )
    return response;
  const { encoding, identityAllowed } = negotiateEncoding(acceptEncoding);
  if (!encoding && !identityAllowed)
    return new Response(null, { status: 406, headers: { Vary: 'Accept-Encoding' } });
  if (!encoding) return response;
  const bytes = Buffer.from(await response.arrayBuffer());
  const headers = new Headers(response.headers);
  headers.set('Vary', 'Accept-Encoding');
  if (bytes.length < COMPRESS_FROM && identityAllowed)
    return new Response(bytes, { status: response.status, headers });
  headers.set('Content-Encoding', encoding);
  headers.delete('content-length');
  return new Response(pack(bytes, encoding), { status: response.status, headers });
}
