import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { AppConnections } from '../../server/connectors/managed/app-connections.ts';
import type { AppBroker } from '../../server/connectors/managed/composio.ts';
import {
  resolveGmailInlineImages,
  rewriteCidImages,
} from '../../server/connectors/managed/gmail-inline-images.ts';
import { mxrComposePlan } from '../../server/connectors/managed/mxr-fallback.ts';
import { createRequestListener } from '../../server/http/request-listener.ts';
import type { ListenerRuntime } from '../../server/http/request-listener.ts';
import { fake } from '../support/fake.ts';

const SAMPLE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="560" height="140" viewBox="0 0 560 140">' +
  '<defs><linearGradient id="bar" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#2b6e3f"/><stop offset="100%" stop-color="#589b6e"/></linearGradient></defs>' +
  '<rect width="560" height="140" fill="#f8f7f4"/>' +
  '<rect x="24" y="48" width="320" height="28" rx="6" fill="url(#bar)"/>' +
  '<text x="24" y="32" font-family="sans-serif" font-size="16" fill="#1c1b18">Timeline 18:00 to 21:00</text>' +
  '</svg>';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function makeConnections(options: {
  publicOrigin?: string;
  sentBrokerCalls?: { slug: string; args: Record<string, unknown> }[];
  mxrCalls?: {
    account: string;
    body: string;
    inlineImages?: readonly { cid: string; png: Buffer }[];
  }[];
  now?: () => number;
}) {
  const db = new DatabaseSync(':memory:');
  const sentBrokerCalls = options.sentBrokerCalls ?? [];
  const broker: AppBroker = {
    async link() {
      return { url: 'https://example.com', remote: 'conn-1', expiresAt: Date.now() + 60_000 };
    },
    async status() {
      return 'ready';
    },
    async googleGrant() {
      return { access: ['gmail_send'], email: 'owner@example.com' };
    },
    async execute() {
      return {};
    },
    async send(slug, _remote, _userId, args) {
      sentBrokerCalls.push({ slug, args });
      return { id: 'composio-msg-1' };
    },
    async remove() {},
    async usage() {
      return 0;
    },
  };
  let cardSeq = 0;
  const app = new AppConnections({
    db,
    key: 'test-key',
    broker,
    assertPrivate: () => {},
    lock: (_k, work) => work(),
    publicOrigin: options.publicOrigin,
    clock: options.now,
    authorizeWrite: () => ({ decision: 'allow', cardId: `card-${++cardSeq}` }),
    ...(options.mxrCalls
      ? {
          mailSendFallback: {
            accounts: () => [
              {
                email: 'owner@example.com',
                label: 'owner@example.com',
                workerId: 'worker-1',
                computer: 'Workstation',
              },
            ],
            send: async (_owner, target, change, _ctx, opts) => {
              options.mxrCalls!.push({
                account: target.email,
                body: String(change.body ?? ''),
                inlineImages: opts.inlineImages,
              });
              return { message_id: 'mxr-msg-1' };
            },
          },
        }
      : {}),
  });
  db.prepare(
    "INSERT INTO app_connections (id,owner,toolkit,remote,identity,label,state,createdAt,updatedAt,googleAccess) VALUES ('c1','owner','gmail','r1','owner@example.com','owner@example.com','ready',1,1,'gmail_send')",
  ).run();
  return { app, db, sentBrokerCalls };
}

const WRITE_CTX = {
  botIds: ['bot-1'],
  chatId: 'chat-1',
  taskId: 'task-1',
  rootRunId: 'run-1',
  deadline: Date.now() + 60_000,
  trust: {},
  botId: 'bot-1',
  botName: 'PA',
};

test('resolveGmailInlineImages renders sanitized SVG to PNG and rejects unsafe SVG or non-PNG base64', () => {
  const rendered = resolveGmailInlineImages([{ cid: 'day-timeline', svg: SAMPLE_SVG, width: 640 }]);
  assert.equal(rendered.length, 1);
  assert.equal(rendered[0]!.cid, 'day-timeline');
  assert.ok(rendered[0]!.png.subarray(0, 8).equals(PNG_MAGIC));
  assert.ok(rendered[0]!.png.length > 500);

  const roundTrip = resolveGmailInlineImages([
    { cid: 'raw-png', pngBase64: rendered[0]!.png.toString('base64') },
  ]);
  assert.deepEqual(roundTrip[0]!.png, rendered[0]!.png);

  assert.throws(
    () =>
      resolveGmailInlineImages([
        {
          cid: 'bad-script',
          svg: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
        },
      ]),
    /disallowed SVG element/i,
  );
  assert.throws(
    () =>
      resolveGmailInlineImages([
        {
          cid: 'bad-ext',
          svg: '<svg xmlns="http://www.w3.org/2000/svg"><a href="https://evil.example/x"><rect width="10" height="10"/></a></svg>',
        },
      ]),
    /external/i,
  );
  assert.throws(
    () =>
      resolveGmailInlineImages([
        {
          cid: 'bad-event',
          svg: '<svg xmlns="http://www.w3.org/2000/svg" onload="x()"><rect width="10" height="10"/></svg>',
        },
      ]),
    /event handler/i,
  );
  assert.throws(
    () =>
      resolveGmailInlineImages([
        { cid: 'not-png', pngBase64: Buffer.from('not a png file').toString('base64') },
      ]),
    /valid PNG/i,
  );
});

test('rewriteCidImages replaces matching cid attributes without altering other URLs', () => {
  const urls = new Map([['chart1', 'https://botroom.example.com/m/abc.png']]);
  const html =
    '<img src="cid:chart1" alt="Chart"><img src=\'cid:chart1\'><img src="cid:other"><a href="https://example.com">Link</a>';
  assert.equal(
    rewriteCidImages(html, urls),
    '<img src="https://botroom.example.com/m/abc.png" alt="Chart"><img src=\'https://botroom.example.com/m/abc.png\'><img src="cid:other"><a href="https://example.com">Link</a>',
  );
});

test('gmail_send with inlineImages prefers mxr cid delivery when an online mxr worker exists', async () => {
  const mxrCalls: {
    account: string;
    body: string;
    inlineImages?: readonly { cid: string; png: Buffer }[];
  }[] = [];
  const { app, sentBrokerCalls } = makeConnections({
    publicOrigin: 'https://botroom.example.com',
    mxrCalls,
  });

  const res = await app.write(
    'owner',
    'gmail_send',
    {
      to: ['owner@example.com'],
      subject: 'Morning brief',
      body: '<p>Today</p><img src="cid:timeline" alt="Timeline">',
      isHtml: true,
      inlineImages: [{ cid: 'timeline', svg: SAMPLE_SVG, width: 640 }],
    },
    WRITE_CTX,
  );

  assert.ok(res);
  assert.equal(res.status, 'done');
  assert.equal(sentBrokerCalls.length, 0);
  assert.equal(mxrCalls.length, 1);
  assert.match(mxrCalls[0]!.body, /src="cid:timeline"/);
  assert.equal(mxrCalls[0]!.inlineImages?.length, 1);
  assert.equal(mxrCalls[0]!.inlineImages![0]!.cid, 'timeline');
  assert.ok(mxrCalls[0]!.inlineImages![0]!.png.subarray(0, 8).equals(PNG_MAGIC));
});

test('gmail_send with inlineImages rewrites cid to signed /m/<token>.png URLs on Composio-only HTTPS installs and refuses secret or localhost runs', async () => {
  let currentNow = 1_700_000_000_000;
  const { app, sentBrokerCalls } = makeConnections({
    publicOrigin: 'https://botroom.example.com',
    now: () => currentNow,
  });

  const res = await app.write(
    'owner',
    'gmail_send',
    {
      to: ['owner@example.com'],
      subject: 'Morning brief',
      body: '<p>Today</p><img src="cid:timeline" alt="Timeline">',
      isHtml: true,
      inlineImages: [{ cid: 'timeline', svg: SAMPLE_SVG, width: 640 }],
    },
    WRITE_CTX,
  );
  assert.ok(res);
  assert.equal(res.status, 'done');
  assert.equal(sentBrokerCalls.length, 1);
  const body = String(sentBrokerCalls[0]!.args.body);
  const match = /src="https:\/\/botroom\.example\.com\/m\/([a-f0-9]{64})\.png"/.exec(body);
  assert.ok(match, body);
  assert.equal(sentBrokerCalls[0]!.args.inlineImages, undefined);

  const token = match[1]!;
  const stored = app.readEmailInlineImage(token);
  assert.ok(stored && stored.subarray(0, 8).equals(PNG_MAGIC));
  assert.equal(app.readEmailInlineImage('bad-token'), null);

  currentNow += 91 * 24 * 60 * 60 * 1000;
  assert.equal(app.readEmailInlineImage(token), null);

  const secretRefused = await app.write(
    'owner',
    'gmail_send',
    {
      to: ['owner@example.com'],
      subject: 'Secret brief',
      body: '<img src="cid:timeline">',
      isHtml: true,
      inlineImages: [{ cid: 'timeline', svg: SAMPLE_SVG, width: 400 }],
    },
    { ...WRITE_CTX, trust: { confidentiality: 'secret' } },
  );
  assert.ok(secretRefused);
  assert.equal(secretRefused.status, 'failed');
  assert.match(String(secretRefused.message), /secret runs require mxr/i);

  const localOnly = makeConnections({ publicOrigin: 'http://127.0.0.1:4310' });
  const localRefused = await localOnly.app.write(
    'owner',
    'gmail_send',
    {
      to: ['owner@example.com'],
      subject: 'Local brief',
      body: '<img src="cid:timeline">',
      isHtml: true,
      inlineImages: [{ cid: 'timeline', svg: SAMPLE_SVG, width: 400 }],
    },
    WRITE_CTX,
  );
  assert.ok(localRefused);
  assert.equal(localRefused.status, 'failed');
  assert.match(String(localRefused.message), /BOTROOM_PUBLIC_ORIGIN/i);
});

test('gmail_send validates inlineImages schema and rejects non-HTML or duplicate cid before sending', async () => {
  const { app, sentBrokerCalls } = makeConnections({
    publicOrigin: 'https://botroom.example.com',
  });

  const nonHtml = await app.write(
    'owner',
    'gmail_send',
    {
      to: ['owner@example.com'],
      subject: 'Plain',
      body: 'Plain text',
      isHtml: false,
      inlineImages: [{ cid: 'a', svg: SAMPLE_SVG }],
    },
    WRITE_CTX,
  );
  assert.ok(nonHtml);
  assert.equal(nonHtml.status, 'invalid_input');
  assert.match(String(nonHtml.message), /isHtml: true/);

  const dupCid = await app.write(
    'owner',
    'gmail_send',
    {
      to: ['owner@example.com'],
      subject: 'Dup',
      body: '<img src="cid:a">',
      isHtml: true,
      inlineImages: [
        { cid: 'a', svg: SAMPLE_SVG },
        { cid: 'a', svg: SAMPLE_SVG },
      ],
    },
    WRITE_CTX,
  );
  assert.ok(dupCid);
  assert.equal(dupCid.status, 'invalid_input');
  assert.match(String(dupCid.message), /unique cid/i);
  assert.equal(sentBrokerCalls.length, 0);
});

test('mxrComposePlan executes single-command --inline cleanly and switches to staged chunks for large PNGs', () => {
  const [img] = resolveGmailInlineImages([{ cid: 'chart', svg: SAMPLE_SVG, width: 480 }]);
  const smallPlan = mxrComposePlan({
    account: 'owner@example.com',
    to: ['owner@example.com'],
    subject: 'Brief',
    body: '<img src="cid:chart">',
    isHtml: true,
    inlineImages: [img!],
  });
  assert.equal(smallPlan.mode, 'single');
  assert.ok(smallPlan.command.length <= 15_500);

  const binDir = mkdtempSync(join(tmpdir(), 'botroom-fake-mxr-'));
  const recordPath = join(binDir, 'captured.json');
  const fakeMxr = join(binDir, 'mxr');
  writeFileSync(
    fakeMxr,
    `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const stdin = fs.readFileSync(0, 'utf8');
const inlineIdx = args.indexOf('--inline');
const inlineSpec = inlineIdx >= 0 ? args[inlineIdx + 1] : '';
const [cid, filePath] = inlineSpec.split('=');
const pngBytes = filePath ? fs.readFileSync(filePath).toString('base64') : '';
fs.writeFileSync(${JSON.stringify(recordPath)}, JSON.stringify({ args, stdin, cid, filePath, pngBytes }));
process.stdout.write(JSON.stringify({ sent: true, message_id: 'fake-1' }));
`,
  );
  chmodSync(fakeMxr, 0o755);
  try {
    const out = execFileSync('sh', ['-c', smallPlan.command], {
      env: { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ''}` },
      encoding: 'utf8',
    });
    assert.deepEqual(JSON.parse(out), { sent: true, message_id: 'fake-1' });
    const captured = JSON.parse(readFileSync(recordPath, 'utf8')) as {
      args: string[];
      stdin: string;
      cid: string;
      filePath: string;
      pngBytes: string;
    };
    assert.equal(captured.cid, 'chart');
    assert.equal(captured.stdin, '<img src="cid:chart">');
    assert.deepEqual(Buffer.from(captured.pngBytes, 'base64'), img!.png);
    assert.equal(existsSync(captured.filePath), false);
  } finally {
    rmSync(binDir, { recursive: true, force: true });
  }

  const bigPng = Buffer.concat([PNG_MAGIC, randomBytes(24_000)]);
  const stagedPlan = mxrComposePlan({
    account: 'owner@example.com',
    to: ['owner@example.com'],
    subject: 'Big Brief',
    body: '<img src="cid:big">',
    isHtml: true,
    inlineImages: [{ cid: 'big', png: bigPng }],
  });
  assert.equal(stagedPlan.mode, 'staged');
  const stageBinDir = mkdtempSync(join(tmpdir(), 'botroom-fake-mxr-staged-'));
  const stageRecordPath = join(stageBinDir, 'captured.json');
  const stageFakeMxr = join(stageBinDir, 'mxr');
  writeFileSync(
    stageFakeMxr,
    `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const htmlIdx = args.indexOf('--html-file');
const htmlFile = htmlIdx >= 0 ? args[htmlIdx + 1] : '';
const html = htmlFile ? fs.readFileSync(htmlFile, 'utf8') : '';
const inlineIdx = args.indexOf('--inline');
const inlineSpec = inlineIdx >= 0 ? args[inlineIdx + 1] : '';
const [cid, filePath] = inlineSpec.split('=');
const pngBytes = filePath ? fs.readFileSync(filePath).toString('base64') : '';
fs.writeFileSync(${JSON.stringify(stageRecordPath)}, JSON.stringify({ html, cid, filePath, pngBytes }));
process.stdout.write(JSON.stringify({ sent: true, message_id: 'fake-staged-1' }));
`,
  );
  chmodSync(stageFakeMxr, 0o755);
  try {
    const tmpDir = execFileSync('sh', ['-c', stagedPlan.mkdtempCommand], {
      encoding: 'utf8',
    }).trim();
    const chunks = stagedPlan.stageChunks(tmpDir);
    assert.ok(chunks.length >= 3);
    for (const chunk of chunks) {
      assert.ok(chunk.length <= 15_500);
      execFileSync('sh', ['-c', chunk]);
    }
    const sendCmd = stagedPlan.sendCommand(tmpDir);
    assert.ok(sendCmd.length <= 15_500);
    const out = execFileSync('sh', ['-c', sendCmd], {
      env: { ...process.env, PATH: `${stageBinDir}:${process.env.PATH ?? ''}` },
      encoding: 'utf8',
    });
    assert.deepEqual(JSON.parse(out), { sent: true, message_id: 'fake-staged-1' });
    const captured = JSON.parse(readFileSync(stageRecordPath, 'utf8')) as {
      html: string;
      cid: string;
      filePath: string;
      pngBytes: string;
    };
    assert.equal(captured.html, '<img src="cid:big">');
    assert.equal(captured.cid, 'big');
    assert.deepEqual(Buffer.from(captured.pngBytes, 'base64'), bigPng);
    assert.equal(existsSync(tmpDir), false);
  } finally {
    rmSync(stageBinDir, { recursive: true, force: true });
  }
});

test('request listener serves /m/<token>.png across sites without auth and returns 404 for unknown tokens', async (t) => {
  const [img] = resolveGmailInlineImages([{ cid: 'chart', svg: SAMPLE_SVG, width: 320 }]);
  const token = 'a'.repeat(64);
  const listener = createRequestListener({
    runtime: fake<ListenerRuntime>({
      pagesConfig: { host: '' },
      appConnections: {
        readEmailInlineImage: (candidate) => (candidate === token ? img!.png : null),
      },
    }),
    token: 'secret-token',
    access: undefined,
    publicOrigin: 'https://botroom.example.com',
    allowedOrigins: new Set(['https://botroom.example.com']),
    web: null,
    serveWebEnabled: false,
    pagesHost: null,
    openPage: () => {},
    httpApp: null,
    privacy: null,
    principalChecks: new WeakMap(),
    requestPrincipals: new WeakMap(),
    scopeKnowledge: () => {},
    trackOpen: () => {},
    logRefusedWorker: () => {},
  });
  const server = createServer(listener);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const port = (server.address() as { port: number }).port;

  const get = (path: string, method = 'GET') =>
    new Promise<{
      status: number;
      headers: Record<string, string | string[] | undefined>;
      body: Buffer;
    }>((resolve, reject) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port,
          path,
          method,
          headers: {
            Host: 'botroom.example.com',
            'Sec-Fetch-Site': 'cross-site',
            'Sec-Fetch-Mode': 'no-cors',
            'Sec-Fetch-Dest': 'image',
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () =>
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers,
              body: Buffer.concat(chunks),
            }),
          );
        },
      );
      req.on('error', reject);
      req.end();
    });

  const ok = await get(`/m/${token}.png`);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers['content-type'], 'image/png');
  assert.equal(ok.headers['cross-origin-resource-policy'], 'cross-origin');
  assert.deepEqual(ok.body, img!.png);

  const head = await get(`/m/${token}.png`, 'HEAD');
  assert.equal(head.status, 200);
  assert.equal(head.headers['content-length'], String(img!.png.length));
  assert.equal(head.body.length, 0);

  const missing = await get(`/m/${'b'.repeat(64)}.png`);
  assert.equal(missing.status, 404);
});
