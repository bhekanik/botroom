import assert from 'node:assert/strict';
import test from 'node:test';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import type { ServerResponse } from 'node:http';
import { gzipped, send } from '../../server/http/json-reply.ts';

const json = JSON.stringify({ text: 'result '.repeat(500) });
const small = JSON.stringify({ ok: true });
const cases = [
  ['br;q=0, *, gzip', 'gzip'],
  ['br;q=0, gzip;q=0, *', null],
  ['gzip, br', 'br'],
  ['br;q=0.5, gzip;q=1', 'gzip'],
  ['gzip;q=1, br;q=0.5', 'gzip'],
  ['gzip;q=0.5, br;q=0.5', 'br'],
  [' GZIP ; Q=0.75, BR;q=0.500 ', 'gzip'],
  ['br;q=0.5, *;q=0.6', 'gzip'],
  ['gzip;q=0, *', 'br'],
  ['*', 'br'],
  ['deflate', null],
  ['', null],
  [undefined, null],
  ['br;q=invalid, gzip;q=0.5', 'gzip'],
  ['br;q=0.0000, gzip;q=0.5', 'gzip'],
  ['br;q=1.001, gzip;q=0.5', 'gzip'],
  ['br;q=0.5;q=0.2, gzip;q=0.5', 'gzip'],
  ['gzip;q=0, br;q=0.000', null],
  ['gzip;q=0, *;q=0, identity;q=0.5', null],
] as const;

for (const [header, coding] of cases)
  test(`JSON compression for Accept-Encoding ${JSON.stringify(header)}`, async () => {
    const response = await gzipped(
      new Response(json, { headers: { 'content-type': 'application/json' } }),
      header,
    );
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-encoding'), coding);
    const body = Buffer.from(await response.arrayBuffer());
    const decoded =
      coding === 'br' ? brotliDecompressSync(body) : coding === 'gzip' ? gunzipSync(body) : body;
    assert.equal(decoded.toString(), json);
  });

function captureSend(acceptEncoding: string | undefined, payload: unknown) {
  let status = 0;
  let headers: Record<string, string | number> = {};
  let body: Buffer = Buffer.alloc(0);
  const res = {
    req: { headers: acceptEncoding === undefined ? {} : { 'accept-encoding': acceptEncoding } },
    writeHead(code: number, nextHeaders: Record<string, string | number>) {
      status = code;
      headers = nextHeaders;
      return this;
    },
    end(chunk?: Buffer | string) {
      body = chunk ? Buffer.from(chunk) : Buffer.alloc(0);
      return this;
    },
  } as unknown as ServerResponse;
  send(res, 200, payload);
  return { status, headers, body };
}

for (const header of [
  'identity;q=0',
  '*;q=0',
  'deflate, identity;q=0',
  'identity; q =0, *;q=0',
  'identity;q= 0, *;q=0',
  'identity;\u00a0q=1, *;q=0',
  '\u00a0identity, *;q=0',
])
  test(`Accept-Encoding ${JSON.stringify(header)} returns 406 with Vary`, async () => {
    const response = await gzipped(
      new Response(json, { headers: { 'content-type': 'application/json' } }),
      header,
    );
    assert.equal(response.status, 406);
    assert.equal(response.headers.get('vary'), 'Accept-Encoding');
    assert.equal(Buffer.from(await response.arrayBuffer()).length, 0);

    const direct = captureSend(header, { ok: true });
    assert.equal(direct.status, 406);
    assert.equal(direct.headers.Vary, 'Accept-Encoding');
    assert.equal(direct.body.length, 0);
  });

test('small JSON body still compresses when identity is disallowed', async () => {
  const response = await gzipped(
    new Response(small, { headers: { 'content-type': 'application/json' } }),
    'gzip, identity;q=0',
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-encoding'), 'gzip');
  assert.equal(gunzipSync(Buffer.from(await response.arrayBuffer())).toString(), small);

  const direct = captureSend('gzip, identity;q=0', { ok: true });
  assert.equal(direct.status, 200);
  assert.equal(direct.headers['Content-Encoding'], 'gzip');
  assert.equal(gunzipSync(direct.body).toString(), small);
});
