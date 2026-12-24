import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';

export const SANDBOX_LIMITS = Object.freeze({
  maxLogs: 50,
  maxLogBytes: 8_192,
  maxHeapMb: 128,
});

export type SandboxCallKind = 'tool' | 'sleep' | 'event';

const CONTEXT_SETUP = String.raw`
const { input, state, log, tools, sleep, sleepUntil, waitForEvent } = (() => {
  const host = globalThis.__host;
  delete globalThis.__host;
  const { invoke, print, now, durable } = host;
  const boot = JSON.parse(host.bootJson);
  const toolByName = new Map(boot.tools.map((entry) => [entry.name, entry]));
  const send = async (kind, name, args) => JSON.parse(await invoke(kind, name, JSON.stringify(args)));
  const call = async (name, args = {}) => {
    if (typeof name !== 'string' || !name) throw new Error('Tool name must be a non-empty string.');
    return send('tool', name, args && typeof args === 'object' ? args : {});
  };
  const tools = new Proxy(Object.freeze({
    call,
    list: () => boot.tools.map((entry) => entry.name),
    describe: (name) => toolByName.get(String(name)) ?? null,
  }), {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop !== 'string') return undefined;
      return (args = {}) => call(prop, args);
    },
  });
  if (durable) {
    const RealDate = Date;
    const clock = () => now();
    RealDate.now = clock;
    const SteadyDate = new Proxy(RealDate, {
      construct: (target, args, self) => Reflect.construct(target, args.length ? args : [clock()], self === SteadyDate ? target : self),
      apply: (target) => new target(clock()).toString(),
    });
    RealDate.prototype.constructor = SteadyDate;
    globalThis.Date = SteadyDate;
    const formats = Intl.DateTimeFormat.prototype;
    const format = Object.getOwnPropertyDescriptor(formats, 'format').get;
    Object.defineProperty(formats, 'format', {
      configurable: true,
      get() {
        const bound = format.call(this);
        return (value) => bound(value === undefined ? clock() : value);
      },
    });
    const formatToParts = formats.formatToParts;
    formats.formatToParts = function (value) {
      return formatToParts.call(this, value === undefined ? clock() : value);
    };
    let seed = boot.seed >>> 0;
    Math.random = () => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
    for (const name of ['WeakRef', 'FinalizationRegistry', 'SharedArrayBuffer', 'Atomics', 'Temporal']) delete globalThis[name];
  }
  const instant = (value) => {
    const at = typeof value === 'number' ? value : new Date(value).getTime();
    if (!Number.isFinite(at)) throw new Error('Pass a time as an ISO string, a Date or milliseconds.');
    return Math.round(at);
  };
  const sleepUntil = async (time) => {
    const until = instant(time);
    if (!durable) {
      print('Test run: skipped a wait until ' + new Date(until).toISOString() + '.');
      return;
    }
    await send('sleep', 'sleep', { until });
  };
  const sleep = async (ms) => {
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) throw new Error('sleep takes a number of milliseconds.');
    return sleepUntil(Date.now() + ms);
  };
  const waitForEvent = async (name, options = {}) => {
    if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9_.-]{0,63}$/i.test(name)) throw new Error('Event name must be 1 to 64 letters, digits, dots, hyphens or underscores.');
    const timeout = options?.timeoutMs ?? boot.eventTimeoutMs;
    if (typeof timeout !== 'number' || !Number.isFinite(timeout) || timeout < 0) throw new Error('timeoutMs must be a number of milliseconds.');
    if (!durable) {
      print('Test run: no event "' + name + '", so waitForEvent returned null.');
      return null;
    }
    return send('event', name, { until: Math.round(Date.now() + timeout) });
  };
  return { input: boot.input, state: boot.state, log: (...args) => print(...args), tools, sleep, sleepUntil, waitForEvent };
})();
`;

const SANDBOX_BOOTSTRAP = String.raw`
const vm = require('node:vm');
const net = require('node:net');
const tls = require('node:tls');
const dgram = require('node:dgram');
const dns = require('node:dns');
const blockedNet = () => { throw new Error('Direct network access is disabled in code_mode. Call tools.* instead.'); };
net.Socket.prototype.connect = blockedNet;
net.connect = blockedNet;
net.createConnection = blockedNet;
tls.connect = blockedNet;
dgram.createSocket = blockedNet;
dns.lookup = blockedNet;
dns.resolve = blockedNet;
if (dns.promises) { dns.promises.lookup = blockedNet; dns.promises.resolve = blockedNet; }
globalThis.fetch = blockedNet;
globalThis.WebSocket = blockedNet;
const pending = new Map();
let nextCallId = 1;
let clock = 0;
let delivered = 0;
let lastStep;
const settled = () => setImmediate(() => process.send({ type: 'idle', delivered }));
function invoke(kind, name, argsJson) {
  return new Promise((resolve, reject) => {
    const id = nextCallId++;
    lastStep = name;
    pending.set(id, { resolve, reject });
    process.send({ type: 'call', id, kind: String(kind), name: String(name), args: JSON.parse(argsJson) });
  });
}
async function run(msg) {
  const logs = [];
  let logBytes = 0;
  const text = (value) => {
    if (typeof value === 'string') return value;
    try { return JSON.stringify(value); } catch { return String(value); }
  };
  const print = (...args) => {
    if (logs.length >= msg.maxLogs || logBytes >= msg.maxLogBytes) return;
    const line = args.map(text).join(' ').slice(0, 512);
    logBytes += Buffer.byteLength(line, 'utf8');
    logs.push(line);
  };
  clock = msg.startedAt;
  const ctx = vm.createContext({
    __host: {
      invoke,
      print,
      now: () => clock,
      durable: msg.durable,
      bootJson: JSON.stringify({ input: msg.input ?? {}, state: msg.state ?? null, tools: msg.tools, seed: msg.seed, eventTimeoutMs: msg.eventTimeoutMs }),
    },
  }, { codeGeneration: { strings: false, wasm: false } });
  try {
    vm.runInContext(${JSON.stringify(CONTEXT_SETUP)}, ctx);
    const raw = await vm.runInContext('(async () => {\n' + msg.code + '\n})()', ctx);
    process.send({ type: 'done', result: raw === undefined ? null : JSON.parse(JSON.stringify(raw)), logs });
  } catch (error) {
    const message = error && typeof error === 'object' && 'message' in error ? String(error.message) : String(error);
    process.send({ type: 'error', error: message, step: lastStep, logs });
  }
}
process.on('message', (msg) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'run') {
    void run(msg);
    if (msg.durable) settled();
    return;
  }
  if (msg.type !== 'result') return;
  if (typeof msg.at === 'number') clock = msg.at;
  const waiter = pending.get(msg.id);
  pending.delete(msg.id);
  delivered += 1;
  if (waiter && msg.ok) waiter.resolve(JSON.stringify(msg.value === undefined ? null : msg.value));
  else if (waiter) waiter.reject(new Error(msg.error || 'Tool call failed.'));
  if (msg.durable) settled();
});
process.send({ type: 'ready' });
`;

export type SandboxMessage =
  | { type: 'ready' }
  | { type: 'idle'; delivered: number }
  | { type: 'call'; id: number; kind: SandboxCallKind; name: string; args: unknown }
  | { type: 'done'; result: unknown; logs: string[] }
  | { type: 'error'; error: string; step?: string; logs: string[] };

export function spawnSandbox(): ChildProcess {
  return spawn(
    process.execPath,
    [
      '--permission',
      '--no-addons',
      '--disallow-code-generation-from-strings',
      `--max-old-space-size=${SANDBOX_LIMITS.maxHeapMb}`,
      '-e',
      SANDBOX_BOOTSTRAP,
    ],
    { env: {}, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] },
  );
}
