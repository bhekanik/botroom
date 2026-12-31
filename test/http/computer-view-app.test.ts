import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { computerViewDocument } from '../../server/http/computer-view-document.ts';

type Sent = Record<string, unknown>;

const PAGE = '<!doctype html><main>Hello</main><script src="client.js"></script>';
const view = {
  html: PAGE,
  client:
    'const worker = new Worker(); worker.addEventListener("message", ({ data }) => heard.push(data)); worker.postMessage("hello");',
  worker:
    'sockets.push(WebSocket); self.addEventListener("message", ({ data }) => self.postMessage([data, self.location.origin, typeof VideoDecoder]));',
  font: '',
  icon: '',
  jobId: 'job-1',
  mode: 'control' as const,
};

function bootstrap(document: string, nonce: string) {
  const start = document.indexOf(`<script nonce="${nonce}">`) + `<script nonce="${nonce}">`.length;
  return document.slice(start, document.indexOf('</script>', start));
}

async function waitFor(ready: () => boolean, label: string, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (!ready()) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

type ViewerSocket = EventTarget & {
  readyState: number;
  send(data: string | ArrayBuffer): void;
  close(): void;
};

function open(Socket: new () => ViewerSocket) {
  const got: unknown[] = [];
  const socket = new Socket();
  for (const type of ['open', 'message', 'close'])
    socket.addEventListener(type, (event) =>
      got.push(event instanceof MessageEvent ? event.data : type),
    );
  return { socket, got };
}

const ports: MessagePort[] = [];
afterEach(() => ports.splice(0).forEach((port) => port.close()));
class Channel extends MessageChannel {
  constructor() {
    super();
    ports.push(this.port1, this.port2);
  }
}

async function load(shell: 'app' | 'frame', bridge = true) {
  const response = computerViewDocument({ ...view }, shell);
  const csp = response.headers.get('content-security-policy') ?? '';
  const nonce = csp.match(/script-src 'nonce-([^']+)'/)![1]!;
  const sent: Sent[] = [];
  const sockets: (new () => ViewerSocket)[] = [];
  const heard: unknown[] = [];
  const page: Record<string, unknown> = {
    MessageChannel: Channel,
    MessageEvent,
    Event,
    EventTarget,
    ArrayBuffer,
    Uint8Array,
    VideoDecoder: class {},
    sockets,
    heard,
    atob,
    btoa,
    location: { hash: '', origin: 'null' },
    webkit: bridge
      ? {
          messageHandlers: {
            botroomView: {
              postMessage: (body: Sent) => sent.push(JSON.parse(JSON.stringify(body))),
            },
          },
        }
      : undefined,
  };
  page.window = page;
  page.parent = page;
  page.self = page;
  runInNewContext(bootstrap(await response.text(), nonce), page);
  return { response, sent, sockets, heard, page };
}

test('the app’s viewer keeps the web’s policy: no network, an opaque origin, one nonce', async () => {
  const frame = computerViewDocument({ ...view }, 'frame');
  const app = computerViewDocument({ ...view }, 'app');
  const policy = (response: Response) =>
    (response.headers.get('content-security-policy') ?? '').replace(/'nonce-[^']+'/, "'nonce'");
  assert.equal(policy(app), policy(frame));
  assert.match(policy(app), /connect-src 'none'/);
  assert.match(policy(app), /worker-src 'none'/);
  assert.match(policy(app), /sandbox allow-scripts$/);
  assert.equal(app.headers.get('set-cookie'), null);
  assert.equal(app.headers.get('cache-control'), 'no-store');
  assert.equal(app.headers.get('referrer-policy'), 'no-referrer');
  const body = await app.text();
  assert.match(body, /messageHandlers/);
  assert.doesNotMatch(body, /window\.parent\.postMessage/);
  assert.doesNotMatch(await frame.text(), /messageHandlers/);
});

test('the screen is decoded in the page, because a worker with an opaque origin has no VideoDecoder', async () => {
  const { heard, sockets } = await load('app');
  await waitFor(() => sockets.length === 1 && heard.length === 1, 'worker message');
  assert.equal(sockets.length, 1);
  assert.deepEqual(heard, [['hello', 'null', 'function']]);
  await assert.rejects(
    async () => computerViewDocument({ ...view, worker: '</script><script>' }),
    /unsupported screen viewer/,
  );
});

test('in the app, the viewer’s socket goes through the app’s bridge, one at a time, and the page never chooses where it goes', async () => {
  const { sent, sockets, page } = await load('app');
  await waitFor(() => sockets.length === 1, 'worker socket constructor');
  const Socket = sockets[0]!;
  const first = open(Socket);
  await waitFor(() => sent.length === 1, 'initial connect message');
  assert.deepEqual(sent, [{ type: 'connect' }], 'the page names no address, job or mode');

  const second = open(Socket);
  await waitFor(() => second.got.length === 1, 'second socket close');
  assert.deepEqual(second.got, ['close'], 'a second socket is refused while one is open');
  assert.equal(sent.length, 1);

  const view = page.__botroomView as {
    open(): void;
    text(data: string, bytes: number): void;
    binary(data: string, bytes: number): void;
    close(): void;
  };
  view.open();
  view.text('hello', 5);
  view.binary(Buffer.from([0, 1, 2, 255]).toString('base64'), 4);
  await waitFor(
    () => first.got.length === 3 && sent.length === 3,
    'open, text, and binary bridge messages',
  );
  assert.equal(first.socket.readyState, 1);
  assert.deepEqual(first.got.slice(0, 2), ['open', 'hello']);
  assert.deepEqual(
    [...new Uint8Array(first.got[2] as ArrayBuffer)],
    [0, 1, 2, 255],
    'binary stays binary',
  );
  assert.deepEqual(sent.splice(1), [
    { type: 'received', bytes: 5 },
    { type: 'received', bytes: 4 },
  ]);

  first.socket.send('keys');
  first.socket.send(new Uint8Array([9, 8]).buffer);
  first.socket.send({ not: 'bytes' } as never);
  first.socket.close();
  await waitFor(() => sent.length === 4, 'forwarded text, binary, and close');
  assert.deepEqual(sent.splice(1), [
    { type: 'text', data: 'keys' },
    { type: 'binary', data: Buffer.from([9, 8]).toString('base64') },
    { type: 'close' },
  ]);

  view.close();
  await waitFor(() => first.got.at(-1) === 'close', 'bridge close event');
  assert.equal(first.got.at(-1), 'close');
  const third = open(Socket);
  await waitFor(() => sent.length === 2, 'reopened socket connect');
  assert.deepEqual(sent.at(-1), { type: 'connect' }, 'after a close, the viewer can open again');
  view.open();
  await waitFor(() => third.got.length === 1, 'reopened socket open event');
  assert.deepEqual(third.got, ['open']);
});

test('the app’s viewer does nothing without the app’s bridge, and the web’s frame never uses one', async () => {
  const outside = await load('app', false);
  assert.deepEqual([outside.sent, outside.sockets], [[], []]);
  assert.equal(outside.page.__botroomView, undefined);
  const frame = await load('frame');
  assert.deepEqual([frame.sent, frame.sockets], [[], []]);
  assert.equal(frame.page.__botroomView, undefined);
});
