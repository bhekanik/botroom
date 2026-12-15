import { test } from 'node:test';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/chord/context';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../../server/runtime/compose.ts';
import { stopWithin } from '../../server/entry/main.ts';
import { fake } from '../support/fake.ts';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import type { AddressInfo, Socket } from 'node:net';

import type { Runtime } from '../../server/runtime/compose.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const options = { modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Fixture' }] };

test('a stop that stalls names the step it waited for and exits non-zero', async () => {
  const logged: string[] = [];
  let exited!: (code: number) => void;
  const exit = new Promise<number>((resolve) => {
    exited = resolve;
  });
  const done: string[] = [];
  void stopWithin(
    [
      [
        'the first step',
        async () => {
          done.push('first');
        },
      ],
      ['the stuck step', () => new Promise(() => {})],
      [
        'the last step',
        async () => {
          done.push('last');
        },
      ],
    ],
    { limitMs: 50, log: (line) => logged.push(line), exit: (code) => exited(code) },
  );
  assert.equal(await exit, 1);
  assert.deepEqual(done, ['first']);
  assert.match(logged.join('\n'), /waiting for the stuck step/);
});

test(
  'runtime.close() returns while a background model call is mid-flight and ignores the abort',
  { timeout: 60_000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'botroom-close-midflight-'));
    const models = createModels();
    models.setProvider(openaiProvider());
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    models.streamSimple = (model) => {
      const stream = createAssistantMessageEventStream();
      const message: AssistantMessage = {
        role: 'assistant',
        api: model.api,
        provider: model.provider,
        model: model.id,
        content: [{ type: 'text', text: 'Hi.' }],
        stopReason: 'stop',
        timestamp: Date.now(),
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      };
      queueMicrotask(() => {
        stream.push({ type: 'done', reason: 'stop', message });
        stream.end(message);
      });
      return stream;
    };
    let runtime: Runtime | null = await createRuntime(dir, {
      ...options,
      models,
      recapGenerate: () => {
        entered();
        return new Promise<string>(() => {});
      },
    });
    t.after(async () => {
      if (runtime) await runtime.close();
      await rm(dir, { recursive: true, force: true });
    });
    const bot = runtime.createBot({ name: 'A' }),
      chat = await runtime.createChat(bot.id);
    const submission = await runtime.submit(chat.id, 'Hello', 'mid-flight', null, {
      source: 'owner',
      words: 'person',
    });
    await submission.wait(ctx);
    void runtime.recaps.refresh(chat.id);
    await started;
    const began = Date.now();
    await runtime.close();
    const took = Date.now() - began;
    runtime = null;
    assert.ok(took < 5000, `runtime.close() took ${took} ms`);
  },
);

async function freePort() {
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, 'close');
  return port;
}

async function deafWorker(port: number, { workerId, token }: { workerId: string; token: string }) {
  const socket = connect(port, '127.0.0.1');
  await once(socket, 'connect');
  socket.write(
    [
      `GET /api/worker/connect?workerId=${workerId} HTTP/1.1`,
      `Host: 127.0.0.1:${port}`,
      'Connection: Upgrade',
      'Upgrade: websocket',
      'Sec-WebSocket-Version: 13',
      'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
      `Authorization: Bearer ${token}`,
      '',
      '',
    ].join('\r\n'),
  );
  const [head] = await once(socket, 'data');
  assert.match(head.toString(), /^HTTP\/1\.1 101 /);
  socket.pause();
  socket.on('error', () => {});
  return socket;
}

test(
  'the coordinator stops within seconds of SIGTERM when a paired worker never answers the close frame',
  { timeout: 180_000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'botroom-stop-deaf-worker-'));
    const setup = await createRuntime(dir, { ...options, models: createModels() });
    const bot = setup.createBot({ name: 'A' });
    const identity = setup.execution.enroll({
      code: setup.execution.createEnrollment({ capabilities: ['tool:node'], botIds: [bot.id] })
        .code,
      name: 'Worker',
    });
    await setup.close();

    const port = await freePort();
    const child = spawn(process.execPath, ['server.mjs'], {
      cwd: ROOT,
      env: { PATH: process.env.PATH, HOME: dir, DATA_DIR: dir, PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk) => {
      output += chunk;
    });
    child.stderr.on('data', (chunk) => {
      output += chunk;
    });
    const exited = once(child, 'exit');
    let worker: Socket | undefined;
    t.after(async () => {
      worker?.destroy();
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
        await exited;
      }
      await rm(dir, { recursive: true, force: true });
    });

    await new Promise<void>((resolve, reject) => {
      const check = () => {
        if (output.includes('Botroom →')) resolve();
      };
      child.stdout.on('data', check);
      check();
      exited.then(
        ([code]) => reject(new Error(`server.mjs exited (${code}) before listening:\n${output}`)),
        reject,
      );
    });
    worker = await deafWorker(port, identity);

    const began = Date.now();
    child.kill('SIGTERM');
    const [code] = await exited;
    const took = Date.now() - began;
    assert.equal(code, 0, output);
    assert.ok(took < 15_000, `stop took ${took} ms`);
  },
);
