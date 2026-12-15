import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { WebSocket } from 'ws';
import { Store } from '../../server/store/store.ts';
import { Execution } from '../../server/execution/execution.ts';
import { createHttpServer } from '../../server/entry/http-server.ts';
import { WorkerAgent } from '../../workers/agent.mjs';
import { fake } from '../support/fake.ts';
import type { EventEmitter } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import type { WorkerSocket } from '../../server/execution/index.ts';
import type { HttpRuntime } from '../../server/entry/index.ts';
import type {
  CoordinatorSocket,
  EnrollFetch,
  SocketConstructor,
} from '../../workers/agent/state.ts';

type Identity = { workerId: string; token: string };
type ClientSocket = new (
  target: URL,
  options: ConstructorParameters<SocketConstructor>[1] & { autoPong: boolean },
) => CoordinatorSocket;

const INTERVAL = 300;
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(predicate: () => unknown, timeout = 5000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (predicate()) return;
    await delay(10);
  }
  assert.fail('condition was not met in time');
}

const closed = (ws: WorkerSocket) =>
  ws.readyState === (WebSocket as typeof WebSocket & { CLOSED: number }).CLOSED
    ? Promise.resolve()
    : once(ws as WorkerSocket & EventEmitter, 'close');

async function fixture(t: TestContext) {
  const store = new Store(':memory:');
  const execution = new Execution(store.db);
  const logged: string[] = [];
  const attached: WorkerSocket[] = [];
  const attach = execution.attach.bind(execution);
  execution.attach = (workerId: string, ws: WorkerSocket) => {
    attached.push(ws);
    return attach(workerId, ws);
  };
  const server = createHttpServer(fake<HttpRuntime>({ execution }), {
    token: 'owner-only-test-token',
    serveWeb: false,
    workerPing: { intervalMs: INTERVAL, log: (line: string) => logged.push(line) },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  t.after(async () => {
    execution.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    store.close();
  });
  const pair = (name: string) =>
    execution.enroll({
      code: execution.createEnrollment({ capabilities: ['tool:node'], botIds: ['*'] }).code,
      name,
    });
  const url = (identity: Identity) =>
    `ws://127.0.0.1:${port}/api/worker/connect?workerId=${identity.workerId}`;
  return { execution, attached, logged, port, pair, url };
}

test(
  'a live worker whose machine is busy stays connected across several intervals',
  { timeout: 30_000 },
  async (t) => {
    const { execution, logged, pair, url } = await fixture(t);
    const identity = pair('Busy');
    const thread = new Worker(
      `
    const { workerData, parentPort } = require('node:worker_threads');
    const WebSocket = require(workerData.ws);
    const socket = new WebSocket(workerData.url, { headers: { authorization: 'Bearer ' + workerData.token } });
    socket.on('open', () => {
      parentPort.postMessage('open');
      // Busy for half of every interval: each pong waits up to that long.
      setInterval(() => { const end = Date.now() + workerData.busy; while (Date.now() < end); }, workerData.interval);
    });
    socket.on('close', () => parentPort.postMessage('closed'));
    parentPort.on('message', () => { socket.terminate(); process.exit(0); });
  `,
      {
        eval: true,
        workerData: {
          ws: createRequire(import.meta.url).resolve('ws'),
          url: url(identity),
          token: identity.token,
          interval: INTERVAL,
          busy: INTERVAL * 0.5,
        },
      },
    );
    const events: string[] = [];
    thread.on('message', (message: string) => events.push(message));
    t.after(async () => {
      thread.postMessage('stop');
      await once(thread, 'exit');
    });
    await until(() => events.includes('open') && execution.connections.has(identity.workerId));
    const socket = execution.connections.get(identity.workerId);
    await delay(8 * INTERVAL);
    assert.deepEqual(events, ['open']);
    assert.equal(execution.connections.get(identity.workerId), socket);
    assert.equal(socket!.readyState, WebSocket.OPEN);
    assert.deepEqual(logged, []);
  },
);

test(
  'a worker agent reconnects after the coordinator terminates its dead socket',
  { timeout: 30_000 },
  async (t) => {
    const { execution, attached, logged, port, pair } = await fixture(t);
    const identity = pair('Agent');
    const dir = mkdtempSync(
      join(realpathSync(process.env.BOTROOM_TEST_TMPDIR || tmpdir()), 'botroom-worker-liveness-'),
    );
    const workspace = join(dir, 'workspace');
    mkdirSync(workspace);
    let made = 0;
    class FirstSocketDeaf extends (WebSocket as unknown as ClientSocket) {
      constructor(target: URL, options: ConstructorParameters<SocketConstructor>[1]) {
        made += 1;
        super(target, { ...options, autoPong: made > 1 });
      }
    }
    const worker = new WorkerAgent(
      {
        coordinatorUrl: `http://127.0.0.1:${port}`,
        name: 'Agent',
        stateDir: join(dir, 'state'),
        workspaces: { fixture: workspace },
        commands: { node: { binary: process.execPath } },
        engines: {},
      },
      {
        WebSocketImpl: FirstSocketDeaf,
        fetchImpl: fake<EnrollFetch>(async () => ({ ok: true, json: async () => identity })),
      },
    );
    t.after(async () => {
      await worker.close();
      rmSync(dir, { recursive: true, force: true });
    });
    await worker.start({ enroll: 'fixture' });
    await until(() => attached.length === 1);
    worker.retryMs = 50;
    await closed(attached[0]!);
    assert.equal(logged.length, 1, logged.join('\n'));
    await until(() => attached.length === 2 && attached[1]!.inventoryReady, 15_000);
    const second = attached[1]!;
    assert.equal(made, 2);
    await delay(5 * INTERVAL);
    assert.equal(execution.connections.get(identity.workerId), second);
    assert.equal(second.readyState, WebSocket.OPEN);
    assert.equal(logged.length, 1, logged.join('\n'));
  },
);
