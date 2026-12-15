import { spawn } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { request } from 'node:http';
import { Duplex } from 'node:stream';
import WebSocket from 'ws';
import { imageCarriesViewer, VIEW_ASSETS, VIEW_SOCKET } from '../person-viewer.ts';
import { fail } from './errors.ts';
import type { RawData } from 'ws';
import type { Readable, Writable } from 'node:stream';
import type { ComputerHost } from '../computer-host.ts';
import type { IdArgs, PersonArgs, ViewRequestArgs } from './records.ts';

export type ViewArgs = PersonArgs & IdArgs & ViewRequestArgs;
export type ViewMode = 'watch' | 'control';
export type Viewer = { mode: ViewMode; port: number; password: string; views: number };
export type ViewDial = (ticket: string) => WebSocket;

export const VOXL_PORTS = { min: 20000, max: 29999 } as const;
const VOXL_TRIES = 3;
export const VIEW_FRAME_LIMIT = 8 * 1024 * 1024;
const ASSET_LIMIT = 8 * 1024 * 1024;
const START_WAIT_MS = 5000;
const PROBE_INTERVAL_MS = 200;
const BACKLOG_LIMIT = 32 * 1024 * 1024;
const TICKET = /^[A-Za-z0-9_-]{32,128}$/;

export function bridge(host: ComputerHost, id: string, port: number): Duplex {
  const child = spawn(
    host.config.podman,
    ['exec', '--interactive', id, '/usr/bin/socat', '-', `TCP:127.0.0.1:${port}`],
    { env: host.env, shell: false, stdio: ['pipe', 'pipe', 'ignore'] },
  );
  const input = child.stdin as Writable,
    output = child.stdout as Readable;
  const stream = new Duplex({
    read() {
      output.resume();
    },
    write(chunk, encoding, done) {
      input.write(chunk, encoding, done);
    },
    final(done) {
      input.end();
      done();
    },
    destroy(error, done) {
      child.kill();
      done(error);
    },
  });
  input.on('error', (error) => stream.destroy(error));
  output.on('data', (chunk) => {
    if (!stream.push(chunk)) output.pause();
  });
  output.on('end', () => stream.push(null));
  child.on('error', (error) => stream.destroy(error));
  return stream;
}

function checkPerson(args: ViewArgs): { id: string; mode: ViewMode } {
  if (args.person !== true) throw fail('view_not_permitted', true);
  if (args.mode !== 'watch' && args.mode !== 'control') throw fail('invalid_view_mode', true);
  if (typeof args.id !== 'string') throw fail('computer_not_found', true);
  return { id: args.id, mode: args.mode };
}

async function runningComputer(
  host: ComputerHost,
  args: ViewArgs,
  workspace: string,
  deadline: number,
) {
  const container = await host.owned(args.id, workspace, deadline);
  if (!container) throw fail('computer_not_found', true);
  if (container.State?.Status !== 'running') throw fail('computer_not_running', true);
  return container;
}

function fetchVoxl(
  host: ComputerHost,
  id: string,
  port: number,
  password: string,
  path: string,
  deadline: number,
): Promise<{ status: number; contentType: string; body: Buffer }> {
  return new Promise((done, reject) => {
    const timer = setTimeout(
      () => {
        call.destroy(fail('viewer_timeout'));
      },
      Math.max(1, deadline - host.now()),
    );
    const call = request(
      {
        createConnection: () => bridge(host, id, port),
        path,
        method: 'GET',
        headers: { host: `localhost:${port}`, authorization: `Bearer ${password}` },
      },
      (response) => {
        const parts: Buffer[] = [];
        let bytes = 0;
        response.on('data', (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > ASSET_LIMIT) {
            response.destroy(fail('view_asset_too_large'));
            return;
          }
          parts.push(chunk);
        });
        response.on('end', () => {
          clearTimeout(timer);
          const type = response.headers['content-type'];
          done({
            status: response.statusCode ?? 502,
            contentType:
              typeof type === 'string' && type.length <= 200 ? type : 'application/octet-stream',
            body: Buffer.concat(parts),
          });
        });
        response.on('error', (error) => {
          clearTimeout(timer);
          reject(error);
        });
      },
    );
    call.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    call.end();
  });
}

async function ensureViewer(
  host: ComputerHost,
  id: string,
  image: unknown,
  mode: ViewMode,
  deadline: number,
): Promise<Viewer> {
  const known = host.viewers.get(id);
  if (known?.mode === mode) return known;
  if (known) host.viewers.delete(id);
  if (!(await imageCarriesViewer(host, image, deadline)))
    throw fail('viewer_update_required', true);
  for (let attempt = 0; attempt < VOXL_TRIES; attempt++) {
    await host.run(['exec', id, '/usr/bin/pkill', '-x', 'voxl'], { deadline, limitMs: 5000 });
    const viewer: Viewer = {
      mode,
      port: randomInt(VOXL_PORTS.min, VOXL_PORTS.max + 1),
      password: randomBytes(24).toString('base64url'),
      views: 0,
    };
    const started = await host.run(
      [
        'exec',
        '--detach',
        '--env=VOXL_PASSWORD',
        '--env=VOXL_PORT',
        '--env=VOXL_MODE',
        id,
        '/usr/local/bin/botroom-viewer',
      ],
      {
        deadline,
        limitMs: 10_000,
        env: { VOXL_PASSWORD: viewer.password, VOXL_PORT: String(viewer.port), VOXL_MODE: mode },
      },
    );
    if (started.timedOut || started.code !== 0) throw fail('viewer_unavailable');
    if (await provenOwn(host, id, viewer, deadline)) {
      host.viewers.set(id, viewer);
      return viewer;
    }
    await stopVoxl(host, id);
    if (host.now() >= deadline) break;
  }
  throw fail('viewer_unavailable');
}

async function provenOwn(
  host: ComputerHost,
  id: string,
  viewer: Viewer,
  deadline: number,
): Promise<boolean> {
  const until = Math.min(deadline, host.now() + START_WAIT_MS);
  for (;;) {
    const answer = await fetchVoxl(host, id, viewer.port, viewer.password, '/', until).catch(
      () => null,
    );
    if (answer?.status === 200) break;
    if (host.now() + PROBE_INTERVAL_MS >= until) return false;
    await new Promise((wake) => setTimeout(wake, PROBE_INTERVAL_MS));
  }
  const wrong = randomBytes(24).toString('base64url');
  const refused = await fetchVoxl(
    host,
    id,
    viewer.port,
    wrong,
    '/',
    Math.min(deadline, host.now() + START_WAIT_MS),
  ).catch(() => null);
  return refused?.status === 401;
}

async function stopVoxl(host: ComputerHost, id: string): Promise<void> {
  await host.run(['exec', id, '/usr/bin/pkill', '-x', 'voxl'], { limitMs: 5000 }).catch(() => {});
}

async function withViewer<Result>(
  host: ComputerHost,
  id: string,
  image: unknown,
  mode: ViewMode,
  deadline: number,
  use: (viewer: Viewer) => Promise<Result>,
): Promise<Result> {
  const known = host.viewers.get(id)?.mode === mode;
  const viewer = await ensureViewer(host, id, image, mode, deadline);
  try {
    return await use(viewer);
  } catch (error) {
    if (!known || viewer.views > 0) throw error;
    host.viewers.delete(id);
    return use(await ensureViewer(host, id, image, mode, deadline));
  }
}

export async function viewAsset(
  host: ComputerHost,
  args: ViewArgs,
  workspace: string,
  deadline: number,
) {
  const { id, mode } = checkPerson(args);
  const path = args.path;
  if (typeof path !== 'string' || !VIEW_ASSETS.has(path)) throw fail('view_path_refused', true);
  const container = await runningComputer(host, args, workspace, deadline);
  const answer = await withViewer(host, id, container.Image, mode, deadline, async (viewer) => {
    try {
      return await fetchVoxl(host, id, viewer.port, viewer.password, path, deadline);
    } catch {
      throw fail('viewer_unavailable');
    }
  });
  return {
    status: answer.status,
    contentType: answer.contentType,
    body: answer.body.toString('base64'),
  };
}

function opened(host: ComputerHost, socket: WebSocket, deadline: number): Promise<void> {
  return new Promise((done, reject) => {
    const timer = setTimeout(
      () => {
        socket.terminate();
        reject(fail('viewer_timeout'));
      },
      Math.max(1, deadline - host.now()),
    );
    socket.on('open', () => {
      clearTimeout(timer);
      done();
    });
    socket.on('error', () => {
      clearTimeout(timer);
      reject(fail('viewer_unavailable'));
    });
    socket.on('close', () => {
      clearTimeout(timer);
      reject(fail('viewer_unavailable'));
    });
  });
}

type Held = {
  socket: WebSocket;
  frames: { data: RawData; isBinary: boolean }[] | null;
  bytes: number;
};

export function hold(socket: WebSocket): Held {
  const held: Held = { socket, frames: [], bytes: 0 };
  socket.on('message', (data: RawData, isBinary: boolean) => {
    if (held.frames === null) return;
    held.bytes += Buffer.isBuffer(data) ? data.length : Buffer.byteLength(String(data));
    if (held.bytes > BACKLOG_LIMIT) {
      socket.terminate();
      return;
    }
    held.frames.push({ data, isBinary });
  });
  return held;
}

export function pipeView(personHeld: Held, voxlHeld: Held, end: () => void): void {
  const person = personHeld.socket,
    voxl = voxlHeld.socket;
  let ended = false;
  const finish = () => {
    if (ended) return;
    ended = true;
    person.close();
    voxl.close();
    end();
  };
  const send = (to: WebSocket, data: RawData, isBinary: boolean) => {
    if (to.readyState !== WebSocket.OPEN) return;
    if (to.bufferedAmount > BACKLOG_LIMIT) {
      finish();
      return;
    }
    to.send(data, { binary: isBinary });
  };
  const forward = (from: Held, to: WebSocket) => {
    const waiting = from.frames ?? [];
    from.frames = null;
    for (const frame of waiting) send(to, frame.data, frame.isBinary);
    from.socket.on('message', (data: RawData, isBinary: boolean) => send(to, data, isBinary));
  };
  forward(personHeld, voxl);
  forward(voxlHeld, person);
  for (const socket of [person, voxl]) {
    socket.on('close', finish);
    socket.on('error', finish);
  }
}

export async function viewOpen(
  host: ComputerHost,
  args: ViewArgs,
  workspace: string,
  deadline: number,
  dial: ViewDial | undefined,
) {
  const { id, mode } = checkPerson(args);
  if (typeof args.ticket !== 'string' || !TICKET.test(args.ticket))
    throw fail('invalid_view_ticket', true);
  if (!dial) throw fail('view_unavailable', true);
  const ticket = args.ticket;
  const { voxl, viewer } = await host.serial(async () => {
    if (host.now() >= deadline) throw fail('deadline_exceeded', true);
    const container = await runningComputer(host, args, workspace, deadline);
    return withViewer(host, id, container.Image, mode, deadline, async (viewer) => {
      const voxl = new WebSocket(`ws://localhost:${viewer.port}${VIEW_SOCKET}`, {
        createConnection: () => bridge(host, id, viewer.port),
        headers: { Authorization: `Bearer ${viewer.password}` },
        maxPayload: VIEW_FRAME_LIMIT,
        followRedirects: false,
      });
      const voxlHeld = hold(voxl);
      await opened(host, voxl, deadline);
      viewer.views++;
      return { voxl: voxlHeld, viewer };
    });
  });
  const release = () => {
    viewer.views--;
    if (viewer.views > 0 || host.viewers.get(id) !== viewer) return;
    host.viewers.delete(id);
    void host.serial(() => stopVoxl(host, id));
  };
  let coordinator: Held;
  try {
    const socket = dial(ticket);
    coordinator = hold(socket);
    await opened(host, socket, deadline);
  } catch (error) {
    voxl.socket.close();
    release();
    throw error;
  }
  pipeView(coordinator, voxl, release);
  return { opened: true };
}

export function forgetViewer(host: ComputerHost, id: string): void {
  host.viewers.delete(id);
}
