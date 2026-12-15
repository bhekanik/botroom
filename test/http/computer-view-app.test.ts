import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { computerViewDocument } from '../../server/http/computer-view-document.ts';

type Sent = Record<string, unknown>;
type Port = MessagePort & { got: unknown[] };

const PAGE = '<!doctype html><main>Hello</main><script src="client.js"></script>';
const view = {
  html: PAGE,
  client: 'new Worker();',
  worker: '',
  font: '',
  icon: '',
  jobId: 'job-1',
  mode: 'control' as const,
};

function bootstrap(document: string, nonce: string) {
  const start = document.indexOf(`<script nonce="${nonce}">`) + `<script nonce="${nonce}">`.length;
  return document.slice(start, document.indexOf('</script>', start));
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

function listen(port: MessagePort): Port {
  const got: unknown[] = [];
  port.onmessage = ({ data }) => got.push(data);
  return Object.assign(port, { got });
}

async function load(shell: 'app' | 'frame', bridge = true) {
  const response = computerViewDocument({ ...view }, shell);
  const csp = response.headers.get('content-security-policy') ?? '';
  const nonce = csp.match(/script-src 'nonce-([^']+)'/)![1]!;
  const sent: Sent[] = [];
  const relays: MessagePort[] = [];
  class Worker {
    postMessage(_value: unknown, ports: MessagePort[]) {
      relays.push(...ports);
    }
  }
  const page: Record<string, unknown> = {
    MessageChannel,
    Blob,
    URL,
    ArrayBuffer,
    Uint8Array,
    Worker,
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
  return { response, sent, relays, page };
}

async function open(relay: MessagePort) {
  const { port1, port2 } = new MessageChannel();
  const port = listen(port1);
  relay.postMessage('connect', [port2]);
  await settle();
  return port;
}

test('the app’s viewer keeps the web’s policy: no network, an opaque origin, one nonce', async () => {
  const frame = computerViewDocument({ ...view }, 'frame');
  const app = computerViewDocument({ ...view }, 'app');
  const policy = (response: Response) =>
    (response.headers.get('content-security-policy') ?? '').replace(/'nonce-[^']+'/, "'nonce'");
  assert.equal(policy(app), policy(frame));
  assert.match(policy(app), /connect-src 'none'/);
  assert.match(policy(app), /sandbox allow-scripts$/);
  assert.equal(app.headers.get('set-cookie'), null);
  assert.equal(app.headers.get('cache-control'), 'no-store');
  assert.equal(app.headers.get('referrer-policy'), 'no-referrer');
  const body = await app.text();
  assert.match(body, /messageHandlers/);
  assert.doesNotMatch(body, /window\.parent\.postMessage/);
  assert.doesNotMatch(await frame.text(), /messageHandlers/);
});

test('in the app, the viewer’s socket goes through the app’s bridge, one at a time, and the page never chooses where it goes', async () => {
  const { sent, relays, page } = await load('app');
  assert.equal(relays.length, 1, 'the viewer’s worker gets its relay');
  const first = await open(relays[0]!);
  assert.deepEqual(sent, [{ type: 'connect' }], 'the page names no address, job or mode');

  const second = await open(relays[0]!);
  assert.deepEqual(second.got, [{ type: 'close' }], 'a second socket is refused while one is open');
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
  await settle();
  assert.deepEqual(first.got[0], { type: 'open' });
  assert.deepEqual(first.got[1], { type: 'message', data: 'hello', bytes: 5 });
  const frame = first.got[2] as { type: string; data: ArrayBuffer; bytes: number };
  assert.equal(frame.type, 'message');
  assert.deepEqual([...new Uint8Array(frame.data)], [0, 1, 2, 255], 'binary stays binary');
  assert.equal(frame.bytes, 4);

  first.postMessage({ type: 'received', bytes: 4 });
  first.postMessage({ type: 'send', data: 'keys' });
  first.postMessage({ type: 'send', data: new Uint8Array([9, 8]).buffer });
  first.postMessage({ type: 'send', data: { not: 'bytes' } });
  first.postMessage({ type: 'close' });
  await settle();
  assert.deepEqual(sent.slice(1), [
    { type: 'received', bytes: 4 },
    { type: 'text', data: 'keys' },
    { type: 'binary', data: Buffer.from([9, 8]).toString('base64') },
    { type: 'close' },
  ]);

  view.close();
  await settle();
  assert.deepEqual(first.got.at(-1), { type: 'close' });
  const third = await open(relays[0]!);
  assert.deepEqual(sent.at(-1), { type: 'connect' }, 'after a close, the viewer can open again');
  view.open();
  await settle();
  assert.deepEqual(third.got, [{ type: 'open' }]);
});

test('the app’s viewer does nothing without the app’s bridge, and the web’s frame never uses one', async () => {
  const outside = await load('app', false);
  assert.deepEqual([outside.sent, outside.relays], [[], []]);
  assert.equal(outside.page.__botroomView, undefined);
  const frame = await load('frame');
  assert.deepEqual([frame.sent, frame.relays], [[], []]);
  assert.equal(frame.page.__botroomView, undefined);
});
