import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { EventEmitter } from 'node:events';
import type { IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { WebSocketServer } from 'ws';
import { Store } from '../../server/store/index.ts';
import { Execution } from '../../server/execution/index.ts';
import type { WorkerSocket } from '../../server/execution/index.ts';
import { WorkerHostProvider } from '../../server/computers/index.ts';
import { WorkerAgent } from '../../workers/agent.mjs';
import { ComputerHost, validateComputerHost } from '../../workers/computer-host.mjs';
import { ComputerEgress } from '../../workers/computer-egress.ts';
import { COMPUTER_FILE_BYTES, WRITE_COMPUTER_FILE } from '../../workers/protocol/computer-files.ts';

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

const podman = process.argv[2] ?? '/usr/bin/podman';
const proxyEnabled = process.argv.includes('--proxy');
const run = promisify(execFile);
const command = (args: string[]) => run(podman, args, { timeout: 30_000, maxBuffer: 1024 * 1024 });
const directory = mkdtempSync(join(tmpdir(), 'botroom-s101-file-'));
const workspace = `s101-${randomUUID()}`,
  home = randomUUID().replaceAll('-', ''),
  volume = `botroom-home-${workspace}-${home}`;
const store = new Store(':memory:'),
  execution = new Execution(store.db);
const bot = store.createBot({
  name: 'Synthetic S101 files',
  instructions: 'Synthetic files only',
  provider: 'fake',
  model: 'fake',
});
const provider = new WorkerHostProvider({ execution });
provider.bindWorkspace(workspace);
const { code } = execution.createEnrollment({ capabilities: ['computer:host'], botIds: [bot.id] });
const identity = execution.enroll({ code, name: 'Synthetic S101 file host' });
const server = new (WebSocketServer as unknown as LoopbackServerClass)({
  host: '127.0.0.1',
  port: 0,
  maxPayload: 65536,
  verifyClient: ({ req }) =>
    req.headers.authorization === `Bearer ${identity.token}` &&
    new URL(req.url!, 'http://127.0.0.1').searchParams.get('workerId') === identity.workerId,
});
await once(server, 'listening');
let agent: WorkerAgent | undefined,
  host!: ComputerHost,
  container!: string,
  route: Awaited<ReturnType<ComputerHost['prepareEgress']>> | undefined,
  volumeCreated = false,
  frames = 0,
  maxFrameBytes = 0;
const browserToken = randomBytes(32).toString('base64url');
const proxy = {
  tokens: [
    {
      hash: createHash('sha256').update(browserToken).digest('hex'),
      kind: 'browser',
      jobId: 's101-input',
      botId: bot.id,
      account: 's101-synthetic',
      expiresAt: Date.now() + 300_000,
    },
  ],
  browserToken,
};
server.on('connection', (socket: WorkerSocket) => {
  socket.on('message', (bytes) => {
    maxFrameBytes = Math.max(maxFrameBytes, (bytes as Buffer).length);
    if (JSON.parse(bytes.toString()).type === 'computer_chunk') frames++;
  });
  execution.attach(identity.workerId, socket);
});
try {
  console.error(JSON.stringify({ stage: 'setup', workspace, home, proxyEnabled }));
  host = new ComputerHost(
    validateComputerHost({
      enabled: true,
      podman,
      ...(proxyEnabled ? { egress: { enabled: true } } : {}),
    })!,
    { stateDir: directory },
  );
  if (proxyEnabled) route = await host.prepareEgress(proxy, workspace, home, Date.now() + 30_000);
  console.error(JSON.stringify({ stage: 'route', configured: !!route }));
  await command(['volume', 'create', volume]);
  volumeCreated = true;
  container = (
    await command([
      'run',
      '--detach',
      '--pull=never',
      `--network=${route?.network ?? 'none'}`,
      '--user=1000:1000',
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges',
      '--memory=128m',
      '--cpus=0.5',
      '--pids-limit=32',
      `--label=botroomWorkspace=${workspace}`,
      `--label=botroomHome=${home}`,
      `--volume=${volume}:/home/botroom:rw,nosuid,nodev`,
      ...(route ? [`--env=HTTPS_PROXY=http://${route.forwarder}:3128`] : []),
      '--entrypoint=/bin/sleep',
      'docker.io/library/debian:trixie-slim',
      '300',
    ])
  ).stdout.trim();
  assert.match(container, /^[0-9a-f]{64}$/);
  await command([
    'exec',
    container,
    'sh',
    '-c',
    `dd if=/dev/zero bs=1048576 count=25 status=none | tr '\\000' a > /home/botroom/s101.unknown
truncate -s ${COMPUTER_FILE_BYTES + 1} /home/botroom/too-large.bin
touch /home/botroom/empty.bin
ln -s /etc/passwd /home/botroom/escape.bin
chmod 644 /home/botroom/s101.unknown /home/botroom/too-large.bin /home/botroom/empty.bin`,
  ]);
  agent = new WorkerAgent({
    coordinatorUrl: `http://127.0.0.1:${server.address().port}`,
    name: 'S101 file host',
    stateDir: join(directory, 'agent'),
    workspaces: { scratch: directory },
  });
  agent.computers = host;
  agent.inventory = async () =>
    ({
      capabilities: [
        'computer:host',
        'computer:files',
        'computer:home-clear',
        ...(route ? ['egress:proxy'] : []),
      ],
      platform: process.platform,
    }) as Awaited<ReturnType<WorkerAgent['inventory']>>;
  agent.credentials = identity as NonNullable<WorkerAgent['credentials']>;
  agent.connect();
  await once(agent.socket as unknown as EventEmitter, 'open', {
    signal: AbortSignal.timeout(15_000),
  });
  console.error(JSON.stringify({ stage: 'connected' }));
  const start = performance.now();
  while (!provider.hosts().length) {
    assert.ok(performance.now() - start < 15_000, 'The synthetic host did not send its hello.');
    await new Promise((resolve) => setImmediate(resolve));
  }
  const read = (path: string) => provider.readFile(`${identity.workerId}/${container}`, path);
  const received = await read('s101.unknown');
  console.error(JSON.stringify({ stage: 'outgoing', bytes: received.bytes.length }));
  const expected = createHash('sha256')
    .update(Buffer.alloc(COMPUTER_FILE_BYTES, 0x61))
    .digest('hex');
  assert.equal(received.bytes.length, COMPUTER_FILE_BYTES);
  assert.equal(received.hash, expected);
  assert.ok(frames > 1 && maxFrameBytes <= 65536);
  const transferredFrames = frames;
  await assert.rejects(read('too-large.bin'), /computer_file_too_large/);
  await assert.rejects(read('escape.bin'), /computer_file_outside_home/);
  await assert.rejects(read('../etc/passwd'), /invalid_computer_file_path/);
  assert.equal(frames, transferredFrames, 'refusals emit no file data');
  assert.equal((await read('empty.bin')).bytes.length, 0);
  const input = Buffer.alloc(COMPUTER_FILE_BYTES, 0x61),
    name = 'incoming.unknown';
  let proxyInput: Record<string, unknown> | null = null;
  if (route) {
    const place = (bytes: Buffer) =>
      provider.placeFile(
        `${identity.workerId}/${container}`,
        { name, bytes, hash: createHash('sha256').update(bytes).digest('hex') },
        { ...proxy, deadline: Date.now() + 30_000 } as unknown as Parameters<
          WorkerHostProvider['placeFile']
        >[2],
      );
    const placed = await place(input);
    console.error(JSON.stringify({ stage: 'incoming', bytes: placed.bytes }));
    assert.deepEqual(placed, { path: `~/inbox/${name}`, bytes: input.length, hash: expected });
    assert.deepEqual((await read(`inbox/${name}`)).bytes, input);
    assert.deepEqual(
      await place(input),
      placed,
      'an identical authenticated replay keeps the file',
    );
    await assert.rejects(place(Buffer.from('different bytes')), /computer_file_exists/);
    assert.equal((await read(`inbox/${name}`)).hash, expected);
    const actual = (await host.owned(container, workspace, Date.now() + 10_000))!;
    assert.deepEqual(Object.keys(actual.NetworkSettings!.Networks!), [route.network]);
    const door = await host.podman([
      'exec',
      route.forwarderId,
      'node',
      '-e',
      'const fs=require("node:fs"),c=require("node:crypto");const m=JSON.parse(fs.readFileSync("/egress-browser/browser.json"));console.log(c.createHash("sha256").update(m[process.argv[1]]||"").digest("hex"))',
      actual.NetworkSettings!.Networks![route.network]!.IPAddress as string,
    ]);
    assert.equal(
      door.trim(),
      proxy.tokens[0]!.hash,
      'the real browser door binds the lease token to this guest',
    );
    proxyInput = {
      passed: true,
      bytes: input.length,
      hash: expected,
      authenticatedPlacement: true,
      identicalReplay: true,
      conflictingReplayRefused: true,
      internalNetworkOnly: true,
      browserDoorBound: true,
    };
  } else {
    await assert.rejects(
      provider.call(
        identity.workerId,
        'placeFile',
        { id: container, name, bytes: input.length, hash: expected },
        Date.now() + 30_000,
        { input },
      ),
      /attachment_proxy_required/,
    );
    const absent = await host.run([
      'exec',
      container,
      'test',
      '!',
      '-e',
      `/home/botroom/inbox/${name}`,
    ]);
    assert.equal(absent.code, 0, 'no inbox write without the proxy');
  }
  const write = (bytes: Buffer, filename = name) =>
    host.run(
      [
        'exec',
        '--interactive',
        container,
        'sh',
        '-c',
        WRITE_COMPUTER_FILE,
        's101-inbox',
        '/home/botroom',
        filename,
        createHash('sha256').update(bytes).digest('hex'),
        String(bytes.length),
      ],
      { input: bytes, deadline: Date.now() + 30_000, maxBytes: 4096 },
    );
  assert.equal((await write(input)).code, 0);
  const inbox = await read(`inbox/${name}`);
  assert.equal(inbox.hash, expected);
  assert.deepEqual(inbox.bytes, input);
  assert.equal((await write(input)).code, 0, 'the same file can be placed again');
  assert.equal(
    (await write(Buffer.from('different bytes'))).code,
    48,
    'a conflicting file stays intact',
  );
  assert.equal((await read(`inbox/${name}`)).hash, expected);
  await command([
    'exec',
    container,
    'sh',
    '-c',
    'mv /home/botroom/inbox /home/botroom/kept-inbox; ln -s /etc /home/botroom/inbox',
  ]);
  assert.equal((await write(input)).code, 45, 'an inbox symlink never receives bytes');
  await provider.removeHome({
    home,
    hostId: identity.workerId,
    providerIds: [`${identity.workerId}/${container}`],
    reason: 'home_cleared',
  });
  console.error(JSON.stringify({ stage: 'cleared' }));
  await assert.rejects(
    command(['volume', 'exists', volume]),
    (error) => (error as { code?: unknown }).code === 1,
  );
  assert.equal(
    (
      await command(['ps', '--all', '--quiet', '--filter', `label=botroomWorkspace=${workspace}`])
    ).stdout.trim(),
    '',
  );
  volumeCreated = false;
  console.log(
    JSON.stringify({
      host: hostname(),
      node: process.version,
      passed: true,
      transport:
        'ComputerHost in rootless Podman through authenticated WorkerAgent/Execution loopback WebSocket',
      bytes: received.bytes.length,
      hash: received.hash,
      frames: transferredFrames,
      maxFrameBytes,
      milliseconds: Math.round(performance.now() - start),
      unknownTypeTransferred: true,
      overLimitRefusedBeforeStreaming: true,
      escapedSymlinkRefusedBeforeStreaming: true,
      emptyFileTransferred: true,
      proxyInput,
      input: {
        bytes: input.length,
        hash: expected,
        authenticatedFramesReachHost: true,
        missingProxyRefusedWithoutWrite: !route,
        separateGuestWriteReadback: true,
        identicalReplay: true,
        conflictingReplayRefused: true,
        inboxSymlinkRefused: true,
      },
      clear: { authenticatedRpc: true, containerRemoved: true, homeVolumeAbsent: true },
      limits: route
        ? 'A disposable Debian guest on the production per-home proxy with a new volume. No installed browser, external request or live coordinator. Library and live deployment acceptance are separate.'
        : 'A disposable network-disabled Debian guest and new home volume, not an installed browser or live coordinator. Incoming RPC refuses without a proxy; guest writes run separately. Library and production proxy acceptance are separate.',
    }),
  );
} catch (error) {
  console.error(
    JSON.stringify({
      stage: 'failed',
      error: (error as Error).message,
      code: (error as { code?: unknown }).code,
    }),
  );
  throw error;
} finally {
  await agent?.close();
  host?.close();
  provider.close();
  execution.close();
  for (const socket of server.clients) socket.terminate();
  await new Promise((resolve) => server.close(resolve));
  const owned = (
    await command([
      'ps',
      '--all',
      '--no-trunc',
      '--filter',
      `label=botroomWorkspace=${workspace}`,
      '--format',
      '{{.ID}}',
    ])
  ).stdout
    .trim()
    .split('\n')
    .filter(Boolean);
  for (const id of owned) {
    assert.match(id, /^[0-9a-f]{64}$/);
    await command(['rm', '--force', id]);
  }
  if (host && proxyEnabled)
    await new ComputerEgress(host, workspace, home).remove(Date.now() + 30_000);
  if (volumeCreated) await command(['volume', 'rm', volume]);
  store.close();
  rmSync(directory, { recursive: true, force: true });
}
