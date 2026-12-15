import dns from 'node:dns';
import net from 'node:net';

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

type AnyArguments = (...args: unknown[]) => unknown;
type ConnectTarget = { path?: string; host?: string; port?: unknown };

export function blockNetwork() {
  const attempts: string[] = [];
  const originalConnect = net.Socket.prototype.connect;
  const originalLookup = dns.lookup,
    originalPromiseLookup = dns.promises.lookup;
  const originalFetch = globalThis.fetch;
  net.Socket.prototype.connect = function connect(this: net.Socket, ...args: unknown[]) {
    const first: unknown = Array.isArray(args[0]) ? args[0][0] : args[0];
    const options = (
      typeof first === 'object' && first !== null ? first : { port: first, host: args[1] }
    ) as ConnectTarget;
    if (!options.path && !LOOPBACK.has(options.host ?? 'localhost')) {
      attempts.push(`connect ${options.host}:${options.port}`);
      const error = Object.assign(
        new Error(`Replay is offline: refused a connection to ${options.host}:${options.port}.`),
        { code: 'EREPLAYOFFLINE' },
      );
      process.nextTick(() => this.destroy(error));
      return this;
    }
    return (originalConnect as AnyArguments).apply(this, args);
  } as typeof originalConnect;
  dns.lookup = ((hostname: string, ...rest: unknown[]) => {
    if (LOOPBACK.has(hostname)) return (originalLookup as AnyArguments)(hostname, ...rest);
    attempts.push(`dns ${hostname}`);
    const callback = rest.find((arg): arg is (error: Error) => void => typeof arg === 'function');
    process.nextTick(() =>
      callback?.(
        Object.assign(new Error(`Replay is offline: refused a DNS lookup of ${hostname}.`), {
          code: 'EREPLAYOFFLINE',
        }),
      ),
    );
    return {};
  }) as typeof dns.lookup;
  dns.promises.lookup = (async (hostname: string) => {
    if (LOOPBACK.has(hostname)) return originalPromiseLookup(hostname);
    attempts.push(`dns ${hostname}`);
    throw Object.assign(new Error(`Replay is offline: refused a DNS lookup of ${hostname}.`), {
      code: 'EREPLAYOFFLINE',
    });
  }) as typeof dns.promises.lookup;
  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (LOOPBACK.has(url.hostname)) return originalFetch(input, init);
    attempts.push(`fetch ${url.origin}`);
    throw Object.assign(new TypeError(`Replay is offline: refused fetch ${url.origin}.`), {
      code: 'EREPLAYOFFLINE',
    });
  };
  const restore = () => {
    net.Socket.prototype.connect = originalConnect;
    dns.lookup = originalLookup;
    dns.promises.lookup = originalPromiseLookup;
    globalThis.fetch = originalFetch;
  };
  return { attempts, restore };
}
