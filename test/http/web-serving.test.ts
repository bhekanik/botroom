import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, request as httpRequest } from 'node:http';
import { createRequestListener } from '../../server/http/request-listener.ts';
import type { ListenerRuntime } from '../../server/http/request-listener.ts';
import { loadWebDist, MISSING_BUILD, serveWeb } from '../../server/http/spa.ts';
import { fake } from '../support/fake.ts';

type FakeRes = {
  status: number;
  headers: Record<string, string | number>;
  body: Buffer | string | null | undefined;
  writeHead(status: number, headers: Record<string, string | number>): void;
  end(body?: Buffer | string): void;
};

function fakeRes(): FakeRes {
  return {
    status: 0,
    headers: {},
    body: null,
    writeHead(status: number, headers: Record<string, string | number>) {
      this.status = status;
      this.headers = headers;
    },
    end(body?: Buffer | string) {
      this.body = body;
    },
  };
}
function dist() {
  const dir = mkdtempSync(join(tmpdir(), 'botroom-web-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><div id="root"></div>');
  writeFileSync(join(dir, 'assets', 'index-abc123.js'), 'console.log(1)');
  writeFileSync(join(dir, 'assets', 'index-abc123.css'), 'body{}');
  writeFileSync(join(dir, 'assets', 'notes.txt'), 'not an allowed type');
  writeFileSync(join(dir, 'theme-init.js'), '1');
  writeFileSync(join(dir, 'early-state.js'), '1');
  return dir;
}

test('app routes return the shell uncached, hashed assets are immutable, and only exact built files are served', () => {
  const web = loadWebDist(dist());
  for (const path of ['/', '/sign-in', '/b/bot-1/c/chat-1']) {
    const res = fakeRes();
    assert.equal(serveWeb(web, 'GET', path, res), true, path);
    assert.equal(res.headers['Cache-Control'], 'no-store');
    assert.match(String(res.body), /id="root"/);
  }
  const res = fakeRes();
  assert.equal(serveWeb(web, 'GET', '/assets/index-abc123.js', res), true);
  assert.equal(res.headers['Cache-Control'], 'public, max-age=31536000, immutable');
  for (const path of [
    '/assets/notes.txt',
    '/assets/../index.html',
    '/assets/%2e%2e/server.mjs',
    '/assets/missing.js',
    '/api/state',
  ]) {
    assert.equal(serveWeb(web, 'GET', path, fakeRes()), false, path);
  }
});

test('HEAD gets the GET headers for the same files and routes, with no body (F5)', () => {
  const web = loadWebDist(dist());
  for (const path of [
    '/',
    '/b/bot-1',
    '/assets/index-abc123.js',
    '/theme-init.js',
    '/early-state.js',
  ]) {
    const get = fakeRes(),
      head = fakeRes();
    assert.equal(serveWeb(web, 'GET', path, get), true);
    assert.equal(serveWeb(web, 'HEAD', path, head), true, path);
    assert.equal(head.status, 200);
    assert.deepEqual(head.headers, get.headers);
    assert.equal(head.headers['Content-Length'], get.body!.length);
    assert.equal(head.body, undefined);
  }
  assert.equal(serveWeb(web, 'HEAD', '/nope', fakeRes()), false);
  assert.equal(serveWeb(web, 'POST', '/', fakeRes()), false);
});

test('missing web/dist answers 503 with build instructions when serveWebEnabled is true, and 404 when disabled', async (t) => {
  const runtime = fake<ListenerRuntime>({
    execution: { enroll: () => ({}), enrollmentStep: () => ({}) },
    pagesConfig: { host: '' },
  });
  const start = async (serveWebEnabled: boolean) => {
    const server = createServer(
      createRequestListener({
        runtime,
        token: '',
        access: undefined,
        publicOrigin: 'http://localhost:4310',
        allowedOrigins: new Set(['http://localhost:4310']),
        web: null,
        serveWebEnabled,
        pagesHost: null,
        openPage: () => {},
        httpApp: null,
        privacy: null,
        principalChecks: new WeakMap(),
        requestPrincipals: new WeakMap(),
        scopeKnowledge: () => {},
        trackOpen: () => {},
        logRefusedWorker: () => {},
      }),
    );
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    t.after(() => server.close());
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('expected TCP port');
    return `http://127.0.0.1:${address.port}`;
  };

  const missingUrl = await start(true);
  const missingReply = await fetch(`${missingUrl}/`);
  assert.equal(missingReply.status, 503);
  assert.equal(await missingReply.text(), MISSING_BUILD);
  assert.match(MISSING_BUILD, /npm run setup/);
  assert.match(MISSING_BUILD, /--ignore-scripts/);

  const disabledUrl = await start(false);
  const disabledReply = await fetch(`${disabledUrl}/`);
  assert.equal(disabledReply.status, 404);
  assert.deepEqual(await disabledReply.json(), { error: 'Web client is disabled.' });
});

test('cross-site top-level document navigations open SPA deep links while API, asset, frame, and write requests stay rejected', async (t) => {
  const runtime = fake<ListenerRuntime>({
    execution: { enroll: () => ({}), enrollmentStep: () => ({}) },
    pagesConfig: { host: '' },
  });
  const web = loadWebDist(dist());
  const rawRequest = (
    port: number,
    path: string,
    { method = 'GET', headers = {} }: { method?: string; headers?: Record<string, string> } = {},
  ) =>
    new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = httpRequest({ hostname: '127.0.0.1', port, path, method, headers }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }),
        );
      });
      req.on('error', reject);
      req.end();
    });

  const start = async (serveWebEnabled: boolean) => {
    const server = createServer(
      createRequestListener({
        runtime,
        token: '',
        access: undefined,
        publicOrigin: 'http://localhost:4310',
        allowedOrigins: new Set(['http://localhost:4310']),
        web,
        serveWebEnabled,
        pagesHost: null,
        openPage: () => {},
        httpApp: null,
        privacy: null,
        principalChecks: new WeakMap(),
        requestPrincipals: new WeakMap(),
        scopeKnowledge: () => {},
        trackOpen: () => {},
        logRefusedWorker: () => {},
      }),
    );
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    t.after(() => server.close());
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('expected TCP port');
    return address.port;
  };

  const navHeaders = {
    'sec-fetch-site': 'cross-site',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-dest': 'document',
    referer: 'https://mail.example.test/',
    accept: 'text/html,application/xhtml+xml',
  };
  const swNavHeaders = {
    ...navHeaders,
    'sec-fetch-dest': 'empty',
  };

  const port = await start(true);
  for (const path of [
    '/b/bot-1?draft=Let%20the%20order%20cancel',
    '/b/bot-1/c/chat-1?at=entry-1',
    '/g/group-1',
    '/',
  ]) {
    for (const headers of [navHeaders, swNavHeaders]) {
      const reply = await rawRequest(port, path, { headers });
      assert.equal(reply.status, 200, `${path} (${headers['sec-fetch-dest']})`);
      assert.match(reply.body, /id="root"/);
      const head = await rawRequest(port, path, { method: 'HEAD', headers });
      assert.equal(head.status, 200, `HEAD ${path} (${headers['sec-fetch-dest']})`);
    }
  }

  for (const [label, path, init] of [
    ['cross-site API navigation', '/api/v1/bots', { headers: navHeaders }],
    ['cross-site SW API navigation', '/api/v1/bots', { headers: swNavHeaders }],
    ['cross-site access navigation', '/api/access', { headers: navHeaders }],
    ['cross-site asset navigation', '/assets/index-abc123.js', { headers: navHeaders }],
    ['cross-site SW asset navigation', '/assets/index-abc123.js', { headers: swNavHeaders }],
    ['cross-site root script navigation', '/theme-init.js', { headers: navHeaders }],
    ['cross-site unknown path', '/unknown-route', { headers: navHeaders }],
    [
      'cross-site iframe navigation',
      '/b/bot-1?draft=hi',
      { headers: { ...navHeaders, 'sec-fetch-dest': 'iframe' } },
    ],
    [
      'cross-site cors fetch',
      '/b/bot-1?draft=hi',
      { headers: { ...navHeaders, 'sec-fetch-mode': 'cors' } },
    ],
    [
      'cross-site cors empty fetch',
      '/b/bot-1?draft=hi',
      { headers: { ...swNavHeaders, 'sec-fetch-mode': 'cors' } },
    ],
    [
      'cross-site no-cors fetch',
      '/b/bot-1?draft=hi',
      { headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' } },
    ],
    [
      'cross-site without navigate metadata',
      '/b/bot-1?draft=hi',
      { headers: { 'sec-fetch-site': 'cross-site' } },
    ],
    ['cross-site POST navigation', '/b/bot-1', { method: 'POST', headers: navHeaders }],
    [
      'cross-site mismatched origin',
      '/b/bot-1',
      { headers: { ...navHeaders, origin: 'https://evil.example' } },
    ],
  ] as const) {
    const reply = await rawRequest(port, path, init);
    assert.equal(reply.status, 403, label);
  }

  const disabledPort = await start(false);
  const disabledReply = await rawRequest(disabledPort, '/b/bot-1?draft=hi', {
    headers: navHeaders,
  });
  assert.equal(disabledReply.status, 403);
  assert.deepEqual(JSON.parse(disabledReply.body), { error: 'Cross-site request rejected.' });
});
