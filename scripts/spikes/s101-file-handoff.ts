import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { EventEmitter } from 'node:events';
import type { IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, realpathSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { hostname, platform, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocketServer } from 'ws';
import { Store } from '../../server/store/index.ts';
import { Execution } from '../../server/execution/index.ts';
import type { WorkerSocket } from '../../server/execution/index.ts';
import { Policy } from '../../server/policy/index.ts';
import { WorkerAgent } from '../../workers/agent.mjs';
import { botHome } from '../../workers/bot-home.ts';
import { readPagePath } from '../../server/pages/index.ts';
import { PAGE_BUNDLE } from '../../workers/protocol/pages-files.ts';

type LoopbackServer = EventEmitter & {
  clients: Set<WorkerSocket & { terminate(): void }>;
  address(): AddressInfo;
  close(done: (error?: Error) => void): void;
};
type LoopbackServerClass = new (options: {
  host: string;
  port: number;
  maxPayload: number;
  verifyClient: (info: { req: IncomingMessage }) => boolean;
}) => LoopbackServer;

const directory = realpathSync(mkdtempSync(join(tmpdir(), 'botroom-s101-')));
const store = new Store(':memory:');
const bot = store.createBot({
  name: 'S101 synthetic transport',
  instructions: 'Synthetic files only',
  provider: 'fake',
  model: 'fake',
});
store.addChat('s101-chat', bot.id, 'S101');
const execution = new Execution(store.db);
const policy = new Policy(store, { changed: () => execution.tick() });
execution.policy = policy as unknown as NonNullable<Execution['policy']>;
policy.computers = execution.access;
const { code } = execution.createEnrollment({
  capabilities: ['workspace:scratch'],
  botIds: [bot.id],
  access: 'full',
});
const identity = execution.enroll({ code, name: 'S101 loopback worker' });
const server = new (WebSocketServer as unknown as LoopbackServerClass)({
  host: '127.0.0.1',
  port: 0,
  maxPayload: 65536,
  verifyClient: ({ req }) =>
    req.headers.authorization === `Bearer ${identity.token}` &&
    new URL(req.url!, 'http://127.0.0.1').searchParams.get('workerId') === identity.workerId,
});
await once(server, 'listening');
let frames = 0,
  maxFrameBytes = 0,
  agent: WorkerAgent | undefined;
server.on('connection', (socket: WorkerSocket) => {
  socket.on('message', (bytes) => {
    maxFrameBytes = Math.max(maxFrameBytes, (bytes as Buffer).length);
    if (JSON.parse(bytes.toString()).type === 'page_chunk') frames++;
  });
  execution.attach(identity.workerId, socket);
});
try {
  agent = new WorkerAgent({
    coordinatorUrl: `http://127.0.0.1:${server.address().port}`,
    name: 'S101 loopback worker',
    stateDir: join(directory, 'worker'),
    workspaces: { scratch: directory },
    generalExecution: true,
  });
  agent.credentials = identity as NonNullable<WorkerAgent['credentials']>;
  agent.connect();
  const readyBy = Date.now() + 15_000;
  while (!execution.workers().some((worker) => worker.id === identity.workerId && worker.online)) {
    assert.ok(Date.now() < readyBy, 'The test worker did not become ready.');
    await delay(10);
  }
  const home = botHome(join(directory, 'worker'), bot.id);
  const bytes = Buffer.alloc(PAGE_BUNDLE.bytes, 0x61);
  const hash = (value: Buffer) => createHash('sha256').update(value).digest('hex');
  writeFileSync(join(home, 's101-limit.html'), bytes);
  const read = (path: string) =>
    readPagePath({
      execution,
      path,
      account: 'owner',
      botId: bot.id,
      chatId: 's101-chat',
      principals: [bot.id],
      requestId: randomUUID(),
      deadline: Date.now() + 120_000,
      trust: {},
    });
  const started = performance.now();
  const received = await read('s101-limit.html');
  assert.equal(received.source.files!.length, 1);
  assert.equal(received.source.files![0]!.bytes.length, bytes.length);
  assert.equal(hash(received.source.files![0]!.bytes), hash(bytes));
  assert.ok(frames > 1 && maxFrameBytes <= 65536);
  const positiveFrames = frames;
  writeFileSync(join(home, 's101-over-limit.html'), 'x');
  truncateSync(join(home, 's101-over-limit.html'), PAGE_BUNDLE.bytes + 1);
  await assert.rejects(read('s101-over-limit.html'), /larger than 25 MB/);
  assert.equal(frames, positiveFrames, 'An oversized file sends no data frame.');
  writeFileSync(join(home, 's101-opaque.bin'), 'Synthetic unknown file type');
  await assert.rejects(
    read('s101-opaque.bin'),
    /single file for a page must be an \.html or \.md file/,
  );
  assert.equal(frames, positiveFrames, 'An unsupported page file sends no data frame.');
  console.log(
    JSON.stringify({
      host: hostname(),
      platform: platform(),
      node: process.version,
      passed: true,
      transport: 'WorkerAgent and Execution over authenticated loopback WebSocket',
      bytes: bytes.length,
      sha256: hash(bytes),
      frames: positiveFrames,
      maxFrameBytes,
      milliseconds: Math.round(performance.now() - started),
      overLimitRefusedBeforeStreaming: true,
      ordinaryBinaryRefusedBeforeStreaming: true,
      limits:
        'This measures the general-execution worker bot-home path, not the separate persistent Podman guest home. It publishes no page and calls no model.',
    }),
  );
} finally {
  await agent?.close();
  execution.close();
  for (const socket of server.clients) socket.terminate();
  await new Promise((resolve) => server.close(resolve));
  store.close();
  rmSync(directory, { recursive: true, force: true });
}
