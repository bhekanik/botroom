import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { Worker } from 'node:worker_threads';
import { WebSocket } from 'ws';
import { WorkerAgent } from '../../workers/agent.mjs';
import { fake } from '../support/fake.ts';
import type { TestContext } from 'node:test';
import type DefaultWebSocket from 'ws';
import type { WorkerAgentOptions } from '../../workers/agent.mjs';

type SocketOptions = ConstructorParameters<NonNullable<WorkerAgentOptions['WebSocketImpl']>>;
type Client = DefaultWebSocket & { once(event: 'ping', listener: (data: Buffer) => void): unknown };

const INTERVAL = 300;
const SILENCE = Math.round((INTERVAL * 40) / 15);
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(predicate: () => unknown, timeout = 5000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (predicate()) return;
    await delay(10);
  }
  assert.fail('condition was not met in time');
}
const busy = (ms: number) => {
  const end = Date.now() + ms;
  while (Date.now() < end);
};

async function standInCoordinator(t: TestContext, { ping }: { ping: boolean }) {
  const thread = new Worker(
    `
    const { workerData, parentPort } = require('node:worker_threads');
    const { WebSocketServer } = require(workerData.ws);
    const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    const live = new Set();
    server.on('listening', () => parentPort.postMessage({ type: 'listening', port: server.address().port }));
    server.on('connection', ws => {
      parentPort.postMessage({ type: 'connection' });
      if (!workerData.ping) return;
      const timer = setInterval(() => ws.ping(), workerData.interval);
      live.add(timer); ws.on('close', () => { clearInterval(timer); live.delete(timer); });
    });
    parentPort.on('message', command => {
      if (command === 'silence') {
        for (const timer of live) clearInterval(timer);
        live.clear();
        for (const ws of server.clients) { ws._socket.pause(); ws._socket.removeAllListeners('data'); }
        parentPort.postMessage({ type: 'silenced' });
      } else { for (const ws of server.clients) ws.terminate(); server.close(); process.exit(0); }
    });
  `,
    {
      eval: true,
      workerData: { ws: createRequire(import.meta.url).resolve('ws'), interval: INTERVAL, ping },
    },
  );
  const connections: number[] = [];
  let port: number | undefined;
  let silenced = false;
  thread.on('message', (message) => {
    if (message.type === 'listening') port = message.port;
    if (message.type === 'connection') connections.push(Date.now());
    if (message.type === 'silenced') silenced = true;
  });
  t.after(async () => {
    thread.postMessage('stop');
    await once(thread, 'exit');
  });
  await until(() => port);
  return {
    port,
    connections,
    silence: async () => {
      thread.postMessage('silence');
      await until(() => silenced);
    },
  };
}

async function agent(t: TestContext, port: number | undefined) {
  const dir = mkdtempSync(
    join(
      realpathSync(process.env.BOTROOM_TEST_TMPDIR || tmpdir()),
      'botroom-coordinator-liveness-',
    ),
  );
  const workspace = join(dir, 'workspace');
  mkdirSync(workspace);
  const sockets: Counted[] = [];
  const logged: string[] = [];
  class Counted extends (WebSocket as unknown as new (...args: SocketOptions) => Client) {
    declare lastPing: number;
    declare closedAt: number;
    constructor(target: SocketOptions[0], options: SocketOptions[1]) {
      super(target, options);
      sockets.push(this);
      this.on('ping', () => {
        this.lastPing = Date.now();
      });
      this.on('close', () => {
        this.closedAt = Date.now();
      });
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
      WebSocketImpl: Counted,
      fetchImpl: fake<NonNullable<WorkerAgentOptions['fetchImpl']>>(async () => ({
        ok: true,
        json: async () => ({ workerId: 'worker-fixture', token: 'worker-token' }),
      })),
      coordinatorSilenceMs: SILENCE,
      log: { log() {}, error: (line: string) => logged.push(line) },
    },
  );
  t.after(async () => {
    await worker.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await worker.start({ enroll: 'fixture' });
  return { worker, sockets, logged };
}

const pinged = (socket: Client) => new Promise((resolve) => socket.once('ping', resolve));

test(
  'a coordinator that goes half-open makes the worker reconnect within the silence window',
  { timeout: 30_000 },
  async (t) => {
    const coordinator = await standInCoordinator(t, { ping: true });
    const { sockets, logged } = await agent(t, coordinator.port);
    await until(() => sockets.length === 1 && sockets[0]!.readyState === WebSocket.OPEN);
    await pinged(sockets[0]!);
    const lag = monitorEventLoopDelay({ resolution: 10 });
    lag.enable();
    t.after(() => lag.disable());
    await coordinator.silence();
    await until(() => coordinator.connections.length === 2, 3 * SILENCE + 5000);
    lag.disable();
    const quiet = sockets[0]!.closedAt - sockets[0]!.lastPing;
    assert.ok(quiet >= SILENCE, `gave up after only ${quiet} ms of silence`);
    const slack = (2 * lag.max) / 1e6 + 250;
    assert.ok(
      quiet <= SILENCE + slack,
      `gave up after ${quiet} ms of silence, allowed ${SILENCE} ms + ${Math.round(slack)} ms slack`,
    );
    const backoff = coordinator.connections[1]! - sockets[0]!.closedAt;
    assert.ok(backoff >= 500, `reconnected only ${backoff} ms after closing`);
    assert.notEqual(sockets[0]!.readyState, WebSocket.OPEN);
    assert.equal(logged.length, 1, logged.join('\n'));
    assert.match(logged[0]!, /The coordinator sent nothing for \d+(\.\d+)? s\. Reconnecting\./);
    await until(() => sockets.length === 2 && sockets[1]!.readyState === WebSocket.OPEN);
    await delay(3 * SILENCE);
    assert.equal(coordinator.connections.length, 2);
    assert.equal(sockets[1]!.readyState, WebSocket.OPEN);
  },
);

test(
  'a worker stalled past the window reads the waiting pings before judging the coordinator',
  { timeout: 30_000 },
  async (t) => {
    const coordinator = await standInCoordinator(t, { ping: true });
    const { sockets, logged } = await agent(t, coordinator.port);
    await until(() => sockets.length === 1 && sockets[0]!.readyState === WebSocket.OPEN);
    await pinged(sockets[0]!);
    busy(1.5 * SILENCE);
    await delay(3 * SILENCE);
    assert.equal(coordinator.connections.length, 1);
    assert.equal(sockets.length, 1);
    assert.equal(sockets[0]!.readyState, WebSocket.OPEN);
    assert.deepEqual(logged, []);
  },
);
