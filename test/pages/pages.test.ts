import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store/store.ts';
import { Privacy } from '../../server/access/index.ts';
import { createSurfaceApplications } from '../../server/application/surface-adapter.ts';
import { findCard } from '../../server/conversation/html-cards.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { createPages } from '../../server/pages/pages.ts';
import { contentPolicy } from '../../server/pages/pages-host.ts';
import { loadShell } from '../../server/pages/pages-shell.ts';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { HttpRuntime } from '../../server/entry/index.ts';
import type { Access } from '../../server/access/index.ts';
import type { PiEntry } from '../../server/conversation/index.ts';
import { fake } from '../support/fake.ts';

type Reply = {
  status: number | undefined;
  headers: http.IncomingHttpHeaders & {
    location: string;
    'content-security-policy': string;
    'permissions-policy': string;
  };
  text: string;
  cookies: string[];
};
type RawOptions = { method?: string; headers?: Record<string, string>; body?: string };

const HOST = 'pages.test';
const DAY = 86_400_000;
const EXPECTED_POLICY =
  "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'; frame-src 'none'; worker-src 'none'; frame-ancestors 'self'; sandbox allow-scripts";

async function world(t: TestContext, { connectionMode = 'tailscale' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'botroom-pages-'));
  const store = new Store(':memory:');
  const bot = store.createBot({
    name: 'Researcher',
    instructions: 'x',
    provider: 'fake',
    model: 'fake',
  });
  const privacy = new Privacy(store);
  privacy.recordBot(bot.id, 'owner');
  const clock = { now: Date.UTC(2026, 10, 12, 9) };
  const pages = createPages({
    db: store.db,
    directory: join(dir, 'pages'),
    now: () => clock.now,
    appOrigin: 'http://127.0.0.1',
    pagesHost: HOST,
    connectionMode,
  });
  store.addChat('chat-1', bot.id, 'Laptops');
  const entries: PiEntry[] = [];
  const runtime = {
    store,
    privacy,
    pages,
    pagesConfig: { host: HOST, appOrigin: 'http://127.0.0.1' },
    transcript: async () => ({ entries }),
    vault: { redactor: () => (text: string) => text },
  };
  const access = fake<Access>({
    identity: async (headers) =>
      (headers as Record<string, string>)['x-test-account'] === 'owner'
        ? { accountId: 'owner', context: 'ctx-owner', owner: true }
        : (headers as Record<string, string>)['x-test-account'] === 'member'
          ? { accountId: 'member', context: 'ctx-member', owner: false }
          : null,
    people: () => [],
  });
  mkdirSync(join(dir, 'dist', '_s'), { recursive: true });
  writeFileSync(
    join(dir, 'dist', 'pages-shell.html'),
    '<!doctype html><html><head><title>Page</title></head><body><div id="root"></div></body></html>',
  );
  writeFileSync(join(dir, 'dist', '_s', 'bar.js'), 'export {};');
  const server = createHttpServer(fake<HttpRuntime>(runtime), {
    access,
    publicOrigin: 'http://127.0.0.1',
    pagesShell: loadShell(join(dir, 'dist')),
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = (server.address() as AddressInfo).port;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
  const setCookies: { host: string; path: string; value: string }[] = [];
  const raw = (
    host: string,
    path: string,
    { method = 'GET', headers = {}, body }: RawOptions = {},
  ) =>
    new Promise<Reply>((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port, path, method, headers: { host, ...headers } },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => {
            const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
            setCookies.push(...cookies.map((value) => ({ host, path, value })));
            resolve({
              status: res.statusCode,
              headers: res.headers as Reply['headers'],
              text: Buffer.concat(chunks).toString('utf8'),
              cookies,
            });
          });
        },
      );
      req.on('error', reject);
      req.end(body);
    });
  const app = (path: string, account?: string | null, extra: RawOptions = {}) =>
    raw('127.0.0.1', path, {
      ...extra,
      headers: { ...(account ? { 'x-test-account': account } : {}), ...(extra.headers ?? {}) },
    });
  const onPage = (id: string, path: string, extra?: RawOptions) =>
    raw(`${id}.${HOST}`, path, extra);
  const publish = (extra: Partial<Parameters<typeof pages.publish>[0]> = {}) =>
    pages.publish({
      account: 'owner',
      botId: bot.id,
      chatId: 'chat-1',
      marked: false,
      title: 'Laptops',
      html: '<!doctype html><html><head><title>t</title></head><body><h1>three laptops</h1><a href="https://example.com/x">out</a></body></html>',
      ...extra,
    });
  async function signIn(id: string, account = 'owner') {
    const handoff = await app(`/api/pages/open?page=${id}`, account);
    assert.equal(handoff.status, 302, handoff.text);
    const target = new URL(handoff.headers.location);
    assert.equal(target.host, `${id}.${HOST}`);
    const opened = await onPage(id, target.pathname + target.search);
    assert.equal(opened.status, 302);
    return opened.cookies[0]!.split(';')[0]!;
  }
  const owner = (id: string, cookie: string, route: string, body?: unknown) =>
    onPage(id, `/_a/${route}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        cookie,
        ...(body === undefined
          ? {}
          : { 'content-type': 'application/json', origin: `http://${id}.${HOST}` }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const frameOf = async (id: string, cookie: string) => {
    const shell = await onPage(id, '/', { headers: { cookie } });
    return { shell, src: /iframe[^>]* data-src="([^"]+)"/.exec(shell.text)?.[1]! };
  };
  return {
    dir,
    port,
    store,
    bot,
    pages,
    clock,
    raw,
    app,
    onPage,
    publish,
    signIn,
    owner,
    frameOf,
    setCookies,
    entries,
    runtime,
    privacy,
  };
}

test('a published page opens on its own host after the handoff, and that host serves nothing else', async (t) => {
  const w = await world(t);
  const page = await w.publish();
  assert.equal(page.link, `http://${page.id}.${HOST}/`);
  assert.match(page.id, /^[a-f0-9]{32}$/);

  const first = await w.onPage(page.id, '/');
  assert.equal(first.status, 200);
  assert.match(first.text, new RegExp(`/api/pages/open\\?page=${page.id}`));
  assert.equal(first.cookies.length, 0);

  const cookie = await w.signIn(page.id);
  assert.match(cookie, /^botroom_page=/);
  const set = w.setCookies.find((entry) => entry.path.startsWith('/_open'))!.value;
  for (const part of ['HttpOnly', 'SameSite=Lax', 'Path=/']) assert.ok(set.includes(part), part);
  assert.ok(!/Domain=/i.test(set), 'a page cookie is host-only');
  const handoff = await w.app(`/api/pages/open?page=${page.id}`, 'owner');
  const spent = new URL(handoff.headers.location);
  assert.equal((await w.onPage(page.id, spent.pathname + spent.search)).status, 302);
  assert.equal((await w.onPage(page.id, spent.pathname + spent.search)).status, 403);

  const { shell, src } = await w.frameOf(page.id, cookie);
  assert.equal(shell.status, 200);
  assert.equal(shell.headers['x-frame-options'], 'DENY');
  assert.match(shell.text, /sandbox="allow-scripts"/);
  assert.ok(
    !/allow-same-origin|allow-top-navigation|allow-popups|allow-forms|allow-downloads/.test(
      shell.text,
    ),
  );
  assert.match(src, /^\/_c\/[A-Za-z0-9_-]{20,}\/index\.html$/);

  const file = await w.onPage(page.id, src);
  assert.equal(file.status, 200);
  assert.match(file.text, /<h1>three laptops<\/h1>/);
  assert.equal(file.headers['content-security-policy'], EXPECTED_POLICY);
  assert.equal(contentPolicy({ scripts: true, own: true }), EXPECTED_POLICY);
  assert.equal(file.headers['access-control-allow-origin'], '*');
  assert.equal(file.headers['x-content-type-options'], 'nosniff');
  assert.equal(file.headers['referrer-policy'], 'no-referrer');
  assert.equal(file.headers['x-robots-tag'], 'noindex, nofollow');
  assert.equal(file.headers['x-dns-prefetch-control'], 'off');
  assert.match(
    file.headers['permissions-policy'],
    /camera=\(\).*microphone=\(\).*clipboard-write=\(\)/,
  );
  assert.equal(
    file.headers['x-frame-options'],
    undefined,
    'the shell frames it: frame-ancestors decides',
  );
  assert.equal(
    (await w.onPage(page.id, '/_c/not-a-token-at-all-0000000000/index.html')).status,
    404,
  );

  for (const path of [
    '/api/state',
    '/api/trust',
    '/api/pages',
    '/api/worker/connect',
    '/sign-in',
    '/assets/index.js',
    '/_c/',
    '/index.html',
    '/%2e%2e/x',
  ]) {
    assert.equal((await w.onPage(page.id, path, { headers: { cookie } })).status, 404, path);
  }
  assert.equal((await w.raw(HOST, '/')).status, 404, 'the bare pages host');
  assert.equal((await w.raw(`a.${page.id}.${HOST}`, '/')).status, 404, 'a name with two labels');
  assert.equal(
    (await w.raw(`${page.id}.${HOST}.`, '/', {})).status,
    200,
    'a trailing dot is the same name',
  );
  assert.equal((await w.onPage(page.id, '/', { method: 'POST' })).status, 404);
  const socket = await new Promise((resolve) => {
    const req = http.request({
      host: '127.0.0.1',
      port: w.port,
      path: '/api/worker/connect?workerId=x',
      headers: { host: `${page.id}.${HOST}`, connection: 'Upgrade', upgrade: 'websocket' },
    });
    req.on('response', (res) => resolve(res.statusCode));
    req.on('upgrade', () => resolve('upgraded'));
    req.on('error', () => resolve('closed'));
    req.end();
  });
  assert.equal(socket, 404, 'a page host does not upgrade to the worker port');

  const impostor = await w.onPage(page.id, '/', {
    headers: { cookie: 'botroom.session_token=abc; __Secure-botroom.session_token=abc' },
  });
  assert.match(impostor.text, /\/api\/pages\/open/);
  assert.ok(
    w.setCookies
      .filter((entry) => entry.host.endsWith(HOST))
      .every((entry) => entry.value.startsWith('botroom_page=')),
  );

  assert.equal((await w.app(`/p/${page.id}/`, 'owner')).status, 404);
  assert.equal((await w.app(`/p/${page.id}/_c/x/index.html`)).status, 401);
});

test('a bot publishes markdown, and the reading template carries its type from the page host', async (t) => {
  const w = await world(t);
  const hostile = await w.publish({ title: '</script><script>alert(1)</script><b>x</b>' });
  const hostileShell = (await w.frameOf(hostile.id, await w.signIn(hostile.id))).shell.text;
  assert.ok(
    !hostileShell.includes('</script><script>alert') && !hostileShell.includes('<b>x</b>'),
    'the title cannot close the shell’s own script or add markup',
  );
  assert.match(hostileShell, /\\u003c\/script\\u003e/);
  const page = await w.publish({
    html: undefined,
    markdown:
      '# Plan\n\n<script>alert(1)</script>\n\n[site](https://example.com) and [bad](javascript:alert(1))\n\n| a | b |\n|---|---|\n| 1 | 2 |\n',
    title: 'Plan',
  });
  const cookie = await w.signIn(page.id);
  const { src } = await w.frameOf(page.id, cookie);
  const body = (await w.onPage(page.id, src)).text;
  assert.match(body, /<h1>Plan<\/h1>/);
  assert.match(body, /<table>/);
  assert.ok(
    !/<script>alert|javascript:/.test(body),
    'raw HTML is dropped and a script link keeps only its words',
  );
  assert.match(body, /<a href="https:\/\/example.com"/);
  const font = /url\((\/_f\/[^)]+)\)/.exec(body)?.[1];
  assert.ok(font, 'the template names its font under the host’s static path');
  const served = await w.onPage(page.id, font);
  assert.equal(served.status, 200);
  assert.equal(served.headers['content-type'], 'font/woff2');
  assert.equal(served.headers['access-control-allow-origin'], '*');
  assert.equal((await w.onPage(page.id, '/_f/../package.json')).status, 404);
  assert.equal((await w.onPage(page.id, '/_f/other.woff2')).status, 404);
});

test('a version from a run that read outside content is rewritten and runs no script, until the person turns scripts on', async (t) => {
  const w = await world(t);
  const hostile = `<!doctype html><html><head><meta http-equiv="refresh" content="0;url=https://evil.example"><link rel="preconnect" href="https://evil.example"><link rel="dns-prefetch" href="//evil.example"></head>
    <body><a href="https://evil.example/?q=secret" ping="https://evil.example/p">read more</a><a href="page2.html">inside</a><iframe src="https://evil.example"></iframe><script>document.title='ran'</script></body></html>`;
  const page = await w.publish({ html: hostile, marked: true, title: 'After a web read' });
  const stored = (await w.pages.readFile(page.id, 1, 'index.html'))!.bytes.toString('utf8');
  for (const gone of [/refresh/i, /preconnect/, /dns-prefetch/, /ping=/, /<iframe/, /href="https:/])
    assert.ok(!gone.test(stored), `${gone} is gone from the stored bytes`);
  assert.match(stored, /botroom-inert-link/);
  assert.match(
    stored,
    /read more \(https:\/\/evil\.example\/\?q=secret\)/,
    'the address is shown as text',
  );
  assert.match(stored, /href="page2.html"/, 'a link inside the page’s own files stays');
  assert.equal(page.scriptsOff, true);

  const cookie = await w.signIn(page.id);
  let { shell, src } = await w.frameOf(page.id, cookie);
  assert.match(shell.text, /sandbox=""/);
  let file = await w.onPage(page.id, src);
  assert.match(file.headers['content-security-policy'], /script-src 'none'/);
  assert.match(file.headers['content-security-policy'], /; sandbox$/);
  assert.ok(!file.text.includes('botroom-page-port'), 'no reporter in a page with scripts off');

  assert.equal(
    (await w.owner(page.id, cookie, 'scripts', { version: 1, on: 'yes' })).status,
    404,
    'a malformed ask is not an action',
  );
  const on = await w.owner(page.id, cookie, 'scripts', { version: 1, on: true });
  assert.equal(on.status, 200, on.text);
  ({ src } = await w.frameOf(page.id, cookie));
  file = await w.onPage(page.id, src);
  assert.match(file.headers['content-security-policy'], /script-src 'self' 'unsafe-inline'/);
  assert.match(file.headers['content-security-policy'], /sandbox allow-scripts$/);
  assert.ok(
    file.text.includes('botroom-page-port'),
    'the link reporter is there once scripts are on',
  );
  assert.match(file.text, /botroom-inert-link/, 'the rewrite is not undone');

  const audit = w.pages.auditFor('owner');
  assert.deepEqual(audit.map((row) => [row.event, row.version, row.actor]).reverse(), [
    ['publish', 1, 'bot'],
    ['scripts_on', 1, 'person'],
  ]);

  await w.publish({ page: page.id, html: '<p>clean</p>', title: 'After a web read' });
  assert.deepEqual(
    w.pages.versions(page.id).map((v) => [v.version, v.marked, v.scriptsOff]),
    [
      [2, false, false],
      [1, true, false],
    ],
  );
  w.pages.setScripts('owner', page.id, 1, false);
  assert.deepEqual(
    w.pages.versions(page.id).map((v) => v.scriptsOff),
    [false, true],
  );
  assert.throws(() => w.pages.setScripts('owner', page.id, 2, true), /already runs scripts/);
});

test('owner only refuses everyone else; each widening is the person’s, written down, and takes effect at once', async (t) => {
  const w = await world(t);
  const page = await w.publish();
  const cookie = await w.signIn(page.id);

  assert.equal((await w.app(`/api/pages/open?page=${page.id}`, 'member')).status, 404);
  const anonymous = await w.app(`/api/pages/open?page=${page.id}`);
  assert.equal(anonymous.status, 302);
  assert.equal(
    anonymous.headers.location,
    `/sign-in?next=${encodeURIComponent(`/api/pages/open?page=${page.id}`)}`,
  );
  assert.equal((await w.onPage(page.id, '/_v')).status, 401);
  assert.equal((await w.onPage(page.id, '/')).status, 200, 'the interstitial, which holds no page');
  assert.ok(!(await w.onPage(page.id, '/')).text.includes('three laptops'));

  const forged: RawOptions[] = [
    { headers: { cookie, 'content-type': 'application/json' } },
    { headers: { cookie, 'content-type': 'application/json', origin: 'https://evil.example' } },
    {
      headers: {
        cookie,
        'content-type': 'application/json',
        origin: `http://${page.id}.${HOST}`,
        'sec-fetch-site': 'cross-site',
      },
    },
    { headers: { cookie, 'content-type': 'text/plain', origin: `http://${page.id}.${HOST}` } },
  ];
  for (const extra of forged)
    assert.equal(
      (await w.onPage(page.id, '/_a/delete', { method: 'POST', body: '{}', ...extra })).status,
      403,
    );
  assert.equal(
    (await w.onPage(page.id, '/_a/source', { headers: { cookie, 'sec-fetch-dest': 'iframe' } }))
      .status,
    403,
  );
  assert.equal((await w.onPage(page.id, '/_a/source')).status, 401, 'no cookie, no source');
  assert.equal(w.pages.row(page.id)!.removed, null);

  assert.equal(
    (await w.owner(page.id, cookie, 'visibility', { visibility: 'household' })).status,
    200,
  );
  const memberCookie = await w.signIn(page.id, 'member');
  assert.equal((await w.onPage(page.id, '/', { headers: { cookie: memberCookie } })).status, 200);
  for (const [route, body] of [
    ['visibility', { visibility: 'network' }],
    ['keep', { keep: true }],
    ['delete', {}],
    ['scripts', { version: 1, on: true }],
  ] as const) {
    assert.equal((await w.owner(page.id, memberCookie, route, body)).status, 403, route);
  }
  for (const route of ['versions', 'source?v=1', 'download?v=1'])
    assert.equal((await w.owner(page.id, memberCookie, route)).status, 403, route);
  assert.equal(w.pages.row(page.id)!.visibility, 'household');
  assert.equal(
    (await w.onPage(page.id, '/')).text.includes('three laptops'),
    false,
    'anonymous still gets no page',
  );

  assert.equal(
    (await w.owner(page.id, cookie, 'visibility', { visibility: 'network' })).status,
    200,
  );
  const lan = await w.frameOf(page.id, '');
  assert.equal(lan.shell.status, 200);
  const lanFile = await w.onPage(page.id, lan.src);
  assert.match(lanFile.text, /three laptops/);
  assert.equal(
    (await w.onPage(page.id, '/_a/versions')).status,
    403,
    'the network sees the page, not the controls',
  );
  assert.equal((await w.owner(page.id, cookie, 'visibility', { visibility: 'owner' })).status, 200);
  assert.equal(
    (await w.onPage(page.id, lan.src)).status,
    404,
    'a content link from the wider time stops working',
  );
  assert.equal((await w.onPage(page.id, '/_v', { headers: { cookie: memberCookie } })).status, 401);
  assert.equal(
    (await w.owner(page.id, cookie, 'versions')).status,
    200,
    'the owner is not signed out by their own change',
  );

  assert.deepEqual(
    w.pages
      .auditFor('owner')
      .map((row) => [row.event, row.detail])
      .reverse(),
    [
      ['publish', 'scripts on'],
      ['visibility', 'household'],
      ['visibility', 'network'],
      ['visibility', 'owner'],
    ],
  );
  assert.throws(() => w.pages.setVisibility('owner', page.id, 'public'), /not available/);
  assert.throws(() => w.pages.setVisibility('member', page.id, 'network'), /not found/i);
  const open = await world(t, { connectionMode: 'https' });
  const exposed = await open.publish();
  assert.throws(
    () => open.pages.setVisibility('owner', exposed.id, 'network'),
    /reachable from the internet/,
  );
  assert.equal(
    open.pages.networkAllowed,
    false,
    'the app is told, so it can turn the choice off with its reason',
  );
});

test('an expired page names its date and its files are gone; a kept page survives; a deleted page says so', async (t) => {
  const w = await world(t);
  const plain = await w.publish({ title: 'Plain' }),
    kept = await w.publish({ title: 'Kept', keep: true }),
    doomed = await w.publish({ title: 'Doomed' });
  assert.equal(plain.expiresAt, w.clock.now + 30 * DAY);
  assert.equal(kept.expiresAt, null);
  const cookie = await w.signIn(doomed.id);
  const keptCookie = await w.signIn(kept.id);
  await w.signIn(plain.id);

  w.clock.now += 20 * DAY;
  const renewed = await w.publish({ page: plain.id, html: '<p>newer</p>', title: 'Plain' });
  assert.equal(renewed.expiresAt, w.clock.now + 30 * DAY);

  const deleted = await w.owner(doomed.id, cookie, 'delete', {});
  assert.equal(deleted.status, 200);
  assert.equal(existsSync(join(w.dir, 'pages', doomed.id)), false);
  assert.equal(
    w.store.db.prepare('SELECT COUNT(*) AS n FROM page_versions WHERE pageId=?').get(doomed.id)!.n,
    0,
  );
  assert.equal(
    w.store.db.prepare('SELECT COUNT(*) AS n FROM page_grants WHERE pageId=?').get(doomed.id)!.n,
    0,
  );
  const gone = await w.onPage(doomed.id, '/');
  assert.equal(gone.status, 410);
  assert.match(gone.text, /This page was deleted\./);
  assert.equal(w.pages.row(doomed.id)!.title, '', 'a deleted page keeps no title');

  w.clock.now += 11 * DAY + 1;
  assert.equal(
    existsSync(join(w.dir, 'pages', plain.id)),
    true,
    'the renewed page is still inside its new date',
  );
  w.clock.now += 20 * DAY;
  const expired = await w.onPage(plain.id, '/');
  assert.equal(expired.status, 410);
  assert.match(
    expired.text,
    /This page expired on (\d{1,2} (?:January|December)|(?:January|December) \d{1,2})/,
  );
  assert.equal(existsSync(join(w.dir, 'pages', plain.id)), false, 'its files are gone');
  assert.equal(w.pages.row(plain.id)!.removedReason, 'expired');
  assert.equal(
    w.pages.row(plain.id)!.title,
    'Plain',
    'the Library keeps the title for 30 more days',
  );

  assert.equal((await w.onPage(kept.id, '/', { headers: { cookie: keptCookie } })).status, 200);
  assert.equal(existsSync(join(w.dir, 'pages', kept.id, '1', 'index.html')), true);
  await w.pages.sweep();
  w.clock.now += 31 * DAY;
  await w.pages.sweep();
  assert.equal(w.pages.row(plain.id)!.title, '');
  assert.equal(w.pages.row(kept.id)!.removed, null);
  assert.deepEqual(
    w.pages
      .auditFor('owner')
      .map((row) => row.event)
      .filter((event) => event !== 'publish')
      .reverse(),
    ['delete', 'expire'],
  );
});

test('the page limits and secret check refuse in plain words, and nothing is written', async (t) => {
  const w = await world(t);
  await assert.rejects(w.publish({ title: '  ' }), /short title/);
  await assert.rejects(w.publish({ html: undefined }), /html or as markdown/);
  await assert.rejects(w.publish({ markdown: '# both' }), /not both/);
  await assert.rejects(w.publish({ html: `<p>${'x'.repeat(200 * 1024)}</p>` }), /KB at most/);
  await assert.rejects(w.publish({ html: '<p>password: hunter2hunter2</p>' }), /saved secret/);
  await assert.rejects(
    w.publish({
      html: '<p>correct-horse</p>',
      redact: (text) => text.replaceAll('correct-horse', '[x]'),
    }),
    /saved secret/,
  );
  await assert.rejects(w.publish({ page: 'f'.repeat(32) }), /not found/i);
  const mine = await w.publish();
  await assert.rejects(
    w.pages.publish({
      account: 'owner',
      botId: 'another-bot',
      chatId: 'c',
      marked: false,
      title: 'T',
      html: '<p>x</p>',
      page: mine.id,
    }),
    /another bot/,
  );
  await assert.rejects(
    w.pages.publish({
      account: 'account:member',
      botId: w.bot.id,
      chatId: 'c',
      marked: false,
      title: 'T',
      html: '<p>x</p>',
      page: mine.id,
    }),
    /not found/i,
  );
  assert.equal(w.store.db.prepare('SELECT COUNT(*) AS n FROM pages').get()!.n, 1);
  for (let i = 0; i < 22; i++) await w.publish({ page: mine.id, html: `<p>v${i}</p>` });
  assert.equal(w.pages.versions(mine.id).length, 20);
  assert.equal(existsSync(join(w.dir, 'pages', mine.id, '1')), false);
  assert.equal(w.pages.list('owner', { botId: w.bot.id })[0]!.version, 23);
  await w.pages.removeBot(w.bot.id);
  assert.equal(existsSync(join(w.dir, 'pages', mine.id)), false);
});

test('the shell is the built bar: its own files only, this page’s record as data, and a frame whose scripts the server decides', async (t) => {
  const w = await world(t);
  const page = await w.publish({ title: 'Laptops' });
  await w.publish({ page: page.id, html: '<p>two</p>' });
  const { shell } = await w.frameOf(page.id, await w.signIn(page.id));
  assert.match(
    shell.headers['content-security-policy'],
    /script-src 'self'; style-src 'self'; font-src 'self'/,
  );
  assert.ok(
    !/<script(?![^>]*(type="application\/json"|src=))/.test(shell.text),
    'no inline script in the shell',
  );
  const data = JSON.parse(
    /<script type="application\/json" id="d">(.*?)<\/script>/s.exec(shell.text)![1]!,
  );
  assert.deepEqual(
    [data.version, data.canManage, data.scriptsOff, data.marked, data.networkAllowed, data.botName],
    [2, true, false, false, true, 'Researcher'],
  );
  assert.deepEqual(
    data.versions.map((v: { version: number; created: unknown }) => [v.version, typeof v.created]),
    [
      [2, 'number'],
      [1, 'number'],
    ],
  );
  assert.equal(data.botFace.v, 1, 'the bar draws the bot’s own face');
  const marked = await w.publish({ marked: true });
  const m = await w.frameOf(marked.id, await w.signIn(marked.id));
  assert.match(m.shell.text, /sandbox=""/);
  assert.equal(
    JSON.parse(/<script type="application\/json" id="d">(.*?)<\/script>/s.exec(m.shell.text)![1]!)
      .marked,
    true,
  );
  const file = await w.onPage(page.id, '/_s/bar.js');
  assert.equal(file.status, 200);
  assert.equal(file.headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.equal((await w.onPage('0'.repeat(32), '/_s/bar.js')).status, 404);
  assert.equal((await w.onPage(page.id, '/_s/../../package.json')).status, 404);
  assert.equal((await w.onPage(page.id, '/_s/missing.js')).status, 404);
  assert.equal(w.pages.networkAllowed, true);
});

test('Make a page publishes a card’s own document once, and only for a card that is there', async (t) => {
  const w = await world(t);
  const card = { title: 'Steps', html: '<p>8,140 a day</p>' };
  w.entries.push(
    fake<PiEntry>({
      model: [
        {
          role: 'assistant',
          content: [{ type: 'toolCall', id: 'call-1', name: 'show_html', arguments: card }],
        },
        { role: 'toolResult', toolCallId: 'call-1', content: [{ type: 'text', text: 'ok' }] },
      ],
    }),
  );
  const surface = createSurfaceApplications(
    fake<Parameters<typeof createSurfaceApplications>[0]>({
      runtime: w.runtime,
      privacy: w.privacy,
      access: { people: () => [] },
      assertPrincipal: async () => {},
      readerDependencies: {},
      card: async (principal, chatId, callId) => {
        const found = findCard(w.entries, callId, { redact: (text) => text });
        return found ? { title: found.title, html: found.html, marked: false } : null;
      },
    }),
  );
  const principal = (account: string) => ({
    account,
    accountId: account,
    context: `ctx-${account}`,
  });
  const post = async (
    body: { chatId: string; callId: string },
    account = 'owner',
    context = `ctx-${account}`,
  ) => {
    try {
      return {
        status: 200,
        page: (
          await surface.publishPageFromCard!(principal(account), body.chatId, {
            callId: body.callId,
            context,
          })
        ).page as { id: string; title: string; fromCall: string },
      };
    } catch (error) {
      return {
        status:
          { not_found: 404, stale_cursor: 409 }[
            (error as { code: 'not_found' | 'stale_cursor' }).code
          ] ?? 400,
        error,
      };
    }
  };
  const first = (await post({ chatId: 'chat-1', callId: 'call-1' })).page!;
  assert.equal(first.title, 'Steps');
  assert.equal(first.fromCall, 'call-1');
  assert.equal((await post({ chatId: 'chat-1', callId: 'call-1' })).page!.id, first.id);
  assert.equal(w.store.db.prepare('SELECT COUNT(*) AS n FROM pages').get()!.n, 1);
  assert.match(
    (await w.pages.readFile(first.id, 1, 'index.html'))!.bytes.toString(),
    /8,140 a day/,
  );
  const read = await surface.listPages!(principal('owner'), w.bot.id);
  assert.equal(read.networkAllowed, true);
  assert.equal(read.pages[0]!.fromCall, 'call-1');
  assert.equal((await post({ chatId: 'chat-1', callId: 'nope' })).status, 404);
  assert.equal(
    (await post({ chatId: 'chat-1', callId: 'call-1' }, 'member')).status,
    404,
    'a chat the account cannot see is as unknown as one that is not there',
  );
  assert.equal(
    (await post({ chatId: 'chat-1', callId: 'call-1' }, 'owner', 'ctx-someone-else')).status,
    409,
  );
});
