import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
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
