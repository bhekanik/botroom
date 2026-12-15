import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  closeSync,
  ftruncateSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../../server/store/store.ts';
import { Execution } from '../../server/execution/execution.ts';
import { Policy } from '../../server/policy/policy.ts';
import { WorkerAgent } from '../../workers/agent.mjs';
import { botHome } from '../../workers/bot-home.ts';
import { readPageBundle } from '../../workers/page-bundle.ts';
import { createPages } from '../../server/pages/pages.ts';
import { createPagesHost } from '../../server/pages/pages-host.ts';
import { readPagePath } from '../../server/pages/page-path-source.ts';
import { fake } from '../support/fake.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { TestContext } from 'node:test';
import type { WorkerMessage } from '../../server/execution/index.ts';
import type { PageSourceFile } from '../../server/pages/index.ts';

type Recorded = {
  req: { method: string; headers: Record<string, string> };
  status: number;
  headers: { 'Content-Type': string; 'Content-Security-Policy': string };
  body: unknown;
  writeHead(status: number, headers: Recorded['headers']): void;
  end(body: unknown): void;
};

class Socket extends EventEmitter {
  readyState = 1;
  declare onSend: (message: Parameters<WorkerAgent['handleMessage']>[0]) => void;
  constructor(onSend: (message: Parameters<WorkerAgent['handleMessage']>[0]) => void) {
    super();
    this.onSend = onSend;
  }
  send(message: string) {
    this.onSend(JSON.parse(message));
  }
  close() {
    this.readyState = 3;
    this.emit('close');
  }
}

async function world(t: TestContext) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'botroom-page-path-')));
  const store = new Store(':memory:');
  const bot = store.createBot({
    name: 'Builder',
    instructions: 'x',
    provider: 'fake',
    model: 'fake',
  });
  store.addChat('chat', bot.id, 'Site');
  const execution = new Execution(store.db);
  const policy = new Policy(store, { changed: () => execution.tick() });
  execution.policy = policy;
  policy.computers = execution.access;
  const pages = createPages({
    db: store.db,
    directory: join(dir, 'pages'),
    appOrigin: 'http://127.0.0.1',
    pagesHost: 'pages.test',
  });
  const host = createPagesHost({
    pages,
    pagesHost: 'pages.test',
    appOrigin: 'http://127.0.0.1',
    shell: { template: null, files: new Map() },
  });
  let agent: WorkerAgent;
  const { code } = execution.createEnrollment({
    capabilities: ['workspace:scratch'],
    botIds: ['*'],
    access: 'full',
  });
  const identity = execution.enroll({ code, name: 'Bot computer' });
  const socket = new Socket((message) => void agent.handleMessage(message));
  agent = new WorkerAgent(
    {
      coordinatorUrl: 'http://127.0.0.1:1',
      name: 'Bot computer',
      stateDir: join(dir, 'state'),
      workspaces: { scratch: dir },
      generalExecution: true,
    },
    { send: (message) => socket.emit('message', Buffer.from(JSON.stringify(message))) },
  );
  execution.attach(identity.workerId, socket);
  execution.receive(
    identity.workerId,
    fake<WorkerMessage>({ type: 'hello', version: 1, inventory: await agent.inventory() }),
  );
  t.after(async () => {
    await agent.close();
    execution.close();
    store.close();
  });
  const home = botHome(join(dir, 'state'), bot.id);
  const read = (path: string, extra: Partial<Parameters<typeof readPagePath>[0]> = {}) =>
    readPagePath({
      execution,
      path,
      account: 'owner',
      botId: bot.id,
      chatId: 'chat',
      principals: [bot.id],
      requestId: `page-${path}-${Math.random()}`,
      trust: {},
      ...extra,
    });
  const publish = (
    extra: Partial<Parameters<typeof pages.publish>[0]> & {
      files?: (PageSourceFile & { type?: string | null })[];
    } = {},
  ) =>
    pages.publish({
      account: 'owner',
      botId: bot.id,
      chatId: 'chat',
      marked: false,
      title: 'Site',
      ...extra,
    });
  const serve = async (
    page: Awaited<ReturnType<typeof publish>>,
    path: string,
    { version = page.version }: { version?: number } = {},
  ) => {
    const token = pages.mintContent(pages.row(page.id)!, version, 'owner');
    const req = { method: 'GET', headers: {} },
      res = {
        req,
        writeHead(status, headers) {
          this.status = status;
          this.headers = headers;
        },
        end(body) {
          this.body = body;
        },
      } as Recorded;
    await host.serve(req as IncomingMessage, res as unknown as ServerResponse, {
      id: page.id,
      path: `/_c/${token}/${path}`,
      query: new URLSearchParams(),
      mode: 'host',
    });
    return res;
  };
  return { dir, home, store, bot, execution, pages, read, publish, serve };
}

const CLIP = randomBytes(300 * 1024);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1, 2, 3, 255]);
function site(home: string) {
  mkdirSync(join(home, 'site', 'docs'), { recursive: true });
  writeFileSync(
    join(home, 'site', 'index.html'),
    '<!doctype html><html><head><link rel="stylesheet" href="style.css"></head><body><img src="logo.png"><a href="docs/guide.html">guide</a><a href="https://evil.example/?q=1">out</a></body></html>',
  );
  writeFileSync(join(home, 'site', 'style.css'), 'body{color:#222}');
  writeFileSync(join(home, 'site', 'logo.png'), PNG);
  writeFileSync(
    join(home, 'site', 'docs', 'guide.html'),
    '<!doctype html><html><head><link rel="preconnect" href="https://evil.example"></head><body><a href="../index.html">home</a><a href="//evil.example/x">out</a></body></html>',
  );
  writeFileSync(join(home, 'site', 'clip.mp4'), CLIP);
  writeFileSync(join(home, 'site', 'notes.xyz'), 'not a page type');
}

test('C1: a folder on the bot’s computer becomes a page version, and its host serves every file under the page’s token path', async (t) => {
  const w = await world(t);
  site(w.home);
  const { source, left } = await w.read('site');
  assert.deepEqual(left, ['notes.xyz'], 'a file a page cannot carry is left out and named');
  const page = await w.publish(source);
  assert.deepEqual(
    w.pages.versions(page.id).map((v) => v.bytes > 0),
    [true],
  );
  const css = await w.serve(page, 'style.css'),
    png = await w.serve(page, 'logo.png'),
    nested = await w.serve(page, 'docs/guide.html'),
    index = await w.serve(page, 'index.html');
  assert.deepEqual([css.status, png.status, nested.status, index.status], [200, 200, 200, 200]);
  assert.equal(css.headers['Content-Type'], 'text/css; charset=utf-8');
  assert.equal(png.headers['Content-Type'], 'image/png');
  assert.deepEqual(png.body, PNG, 'binary bytes arrive unchanged');
  assert.deepEqual(
    (await w.serve(page, 'clip.mp4')).body,
    CLIP,
    'a file larger than one frame arrives whole',
  );
  assert.match(String(nested.body), /\.\.\/index\.html/);
  assert.match(index.headers['Content-Security-Policy'], /script-src 'self' 'unsafe-inline'/);
  assert.equal((await w.serve(page, 'notes.xyz')).status, 404);
  assert.equal((await w.serve(page, '../index.html')).status, 404);
  assert.deepEqual(
    w.execution.access
      .audit('owner')
      .map((row) => row.decision)
      .reverse(),
    ['allowed', 'completed'],
  );
  assert.equal(w.execution.pageBundles.take('none'), null);
  writeFileSync(join(w.home, 'report.html'), '<p>report</p>');
  writeFileSync(join(w.home, 'report.md'), '# Report\n\nBody text.');
  const single = await w.publish((await w.read('~/report.html')).source),
    md = await w.publish((await w.read(join(w.home, 'report.md'))).source);
  assert.match(String((await w.serve(single, 'index.html')).body), /<p>report<\/p>/);
  assert.match(String((await w.serve(md, 'index.html')).body), /Body text/);
});

test('C2: a symlink out, a “..” path, a hidden file and an oversize folder are refused in plain words, and nothing is published', async (t) => {
  const w = await world(t);
  const outside = join(w.dir, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'secret.html'), '<p>not yours</p>');
  const make = (name: string, build: (folder: string) => void) => {
    const folder = join(w.home, name);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'index.html'), '<p>ok</p>');
    build(folder);
    return name;
  };
  const cases: [string, RegExp][] = [
    [
      make('link', (folder) => symlinkSync(outside, join(folder, 'out'))),
      /“out” is a symlink|symlink/,
    ],
    [make('hidden', (folder) => writeFileSync(join(folder, '.env'), 'KEY=1')), /hidden file/],
    [
      make('big', (folder) => {
        const fd = openSync(join(folder, 'video.mp4'), 'w');
        ftruncateSync(fd, 26 * 1024 * 1024);
        closeSync(fd);
      }),
      /larger than 25 MB/,
    ],
    ['site/../../outside', /“\.\.”/],
    [outside, /outside your home/],
    [make('noindex', (folder) => rmSync(join(folder, 'index.html'))), /needs an index\.html/],
  ];
  for (const [path, reason] of cases) {
    await assert.rejects(readPageBundle({ home: w.home, path, emit: () => true }), reason, path);
    await assert.rejects(w.read(path), /Nothing was published/, path);
  }
  symlinkSync(outside, join(w.home, 'linked-site'));
  await assert.rejects(w.read('linked-site'), /symlink/);
  await assert.rejects(w.read('missing'), /nothing at/);
  assert.equal(w.store.db.prepare('SELECT COUNT(*) AS n FROM pages').get()!.n, 0);
  w.execution.pageBundles.chunk('job', { index: 1, data: 'AAAA' });
  assert.match(
    w.execution.pageBundles.settle('job', {
      kind: 'folder',
      files: [{ path: 'index.html', bytes: 3 }],
      bytes: 3,
      chunks: 1,
      hash: 'x',
    })!,
    /did not arrive whole/,
  );
});

test('C3: from a marked run every HTML file in the folder is rewritten and its scripts are off', async (t) => {
  const w = await world(t);
  site(w.home);
  const page = await w.publish({ ...(await w.read('site')).source, marked: true });
  assert.equal(page.scriptsOff, true);
  const index = String((await w.serve(page, 'index.html')).body),
    nested = await w.serve(page, 'docs/guide.html');
  assert.ok(!index.includes('href="https://evil.example'), 'a link out of the top page is text');
  assert.match(index, /href="docs\/guide\.html"/, 'a link to a file in the folder stays');
  assert.ok(
    !String(nested.body).includes('preconnect') && !/href="\/\/evil/.test(String(nested.body)),
    'the nested page is rewritten too',
  );
  assert.match(
    String(nested.body),
    /href="\.\.\/index\.html"/,
    'a relative link is read against the nested file, so it stays',
  );
  assert.match(nested.headers['Content-Security-Policy'], /script-src 'none'/);
  await assert.rejects(
    w.publish({
      marked: true,
      files: [
        { path: 'index.html', type: 'text/html', bytes: Buffer.from('<p>x</p>') },
        { path: 'a.svg', type: 'image/svg+xml', bytes: Buffer.from('<svg/>') },
      ],
    }),
    /SVG/,
  );
  await assert.rejects(
    w.publish({
      files: [
        { path: 'index.html', type: 'text/html', bytes: Buffer.from('<p>x</p>') },
        { path: 'x.css', type: 'text/css', bytes: Buffer.from('/* password: hunter2hunter2 */') },
      ],
    }),
    /x\.css.*secret/,
  );
  await assert.rejects(
    w.publish({ files: [{ path: '../evil.html', type: 'text/html', bytes: Buffer.from('x') }] }),
    /“\.\.”/,
  );
});
