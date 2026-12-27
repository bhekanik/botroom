import { randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import type { RawData } from 'ws';
import { VIEW_MAX_PAYLOAD } from './person-view.ts';
import type { PersonView } from './person-view.ts';

export const VIEW_CLOSE = {
  forbidden: 4403,
  busy: 4409,
  ended: 4410,
} as const;
export type ViewRelayPhase = 'deciding' | 'waiting_worker' | 'piping' | 'ended';
export type ViewRelayEvent = 'decided' | 'worker_attached' | 'open_failed' | 'close';
export const VIEW_RELAY_TRANSITIONS: Readonly<
  Record<ViewRelayPhase, Readonly<Partial<Record<ViewRelayEvent, ViewRelayPhase>>>>
> = Object.freeze({
  deciding: Object.freeze({ decided: 'waiting_worker', close: 'ended' }),
  waiting_worker: Object.freeze({
    worker_attached: 'piping',
    open_failed: 'ended',
    close: 'ended',
  }),
  piping: Object.freeze({ close: 'ended' }),
  ended: Object.freeze({}),
});
export function nextViewRelayPhase(
  from: ViewRelayPhase,
  event: ViewRelayEvent,
): ViewRelayPhase | null {
  return VIEW_RELAY_TRANSITIONS[from][event] ?? null;
}
export type ViewDecision = PersonView | { close: number; reason: string };
export type ViewRelayOptions = { now?: () => number; ticketMs?: number; checkMs?: number };

type Ticket = {
  workerId: string;
  computerId: string;
  expires: number;
  attach(worker: WebSocket): void;
};
type View = {
  computerId: string;
  context: string;
  account: string | null;
  current(): boolean;
  end(code: number, reason: string): void;
};
export type ViewStartOptions = { take?: boolean; account?: string | null };

const EARLY_BYTES = 1024 * 1024;
const BACKLOG_BYTES = 64 * 1024 * 1024;

export class ViewRelay {
  declare now: () => number;
  declare ticketMs: number;
  declare checkMs: number;
  declare browsers: WebSocketServer;
  declare workers: WebSocketServer;
  declare tickets: Map<string, Ticket>;
  declare views: Map<string, View>;

  constructor({ now = Date.now, ticketMs = 15_000, checkMs = 1000 }: ViewRelayOptions = {}) {
    this.now = now;
    this.ticketMs = ticketMs;
    this.checkMs = checkMs;
    this.browsers = new WebSocketServer({
      noServer: true,
      maxPayload: VIEW_MAX_PAYLOAD,
      perMessageDeflate: false,
    });
    this.workers = new WebSocketServer({
      noServer: true,
      maxPayload: VIEW_MAX_PAYLOAD,
      perMessageDeflate: false,
    });
    this.tickets = new Map();
    this.views = new Map();
  }

  browser(
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    context: string,
    decide: () => Promise<ViewDecision>,
    options: ViewStartOptions = {},
  ): void {
    this.browsers.handleUpgrade(req, socket, head, (ws) => {
      this.start(ws, context, decide, options).catch(() => ws.terminate());
    });
  }

  async start(
    browser: WebSocket,
    context: string,
    decide: () => Promise<ViewDecision>,
    options: ViewStartOptions = {},
  ): Promise<void> {
    const state: { phase: ViewRelayPhase } = { phase: 'deciding' };
    const step = (event: ViewRelayEvent): boolean => {
      const next = nextViewRelayPhase(state.phase, event);
      if (!next) return false;
      state.phase = next;
      return true;
    };
    const early: [RawData, boolean][] = [];
    let earlyBytes = 0;
    const hold = (data: RawData, binary: boolean) => {
      earlyBytes += size(data);
      if (earlyBytes > EARLY_BYTES) browser.close(1009, 'Too much input before the screen opened.');
      else early.push([data, binary]);
    };
    browser.on('message', hold);
    browser.on('error', () => browser.terminate());
    let target: ViewDecision;
    try {
      target = await decide();
    } catch {
      step('close');
      return browser.close(1011, 'The screen could not open.');
    }
    if ('close' in target) {
      step('close');
      return browser.close(target.close, fit(target.reason));
    }
    if (browser.readyState !== WebSocket.OPEN) {
      step('close');
      return;
    }
    const held = this.views.get(target.computerId);
    const canPreempt =
      options.take === true &&
      held !== undefined &&
      ((options.account != null && held.account === options.account) || held.context === context);
    if (held?.current() && !canPreempt) {
      step('close');
      return browser.close(VIEW_CLOSE.busy, 'Another viewer has this computer open.');
    }
    held?.end(
      VIEW_CLOSE.ended,
      canPreempt ? 'Opened in another tab or device.' : 'Control of this computer changed.',
    );
    if (!step('decided')) return;

    let worker: WebSocket | null = null,
      watch: NodeJS.Timeout | undefined,
      expiry: NodeJS.Timeout | undefined;
    let refuse: (error: Error) => void = () => {};
    const ticket = randomBytes(32).toString('base64url');
    const end = (code: number, reason: string, event: 'close' | 'open_failed' = 'close') => {
      if (!step(event)) return;
      clearInterval(watch);
      clearTimeout(expiry);
      this.tickets.delete(ticket);
      refuse(new Error('view_ended'));
      if (this.views.get(target.computerId) === view) this.views.delete(target.computerId);
      if (browser.readyState === WebSocket.OPEN || browser.readyState === WebSocket.CONNECTING)
        browser.close(code, reason);
      if (
        worker &&
        (worker.readyState === WebSocket.OPEN || worker.readyState === WebSocket.CONNECTING)
      )
        worker.close(1000, 'The viewer closed.');
    };
    const view: View = {
      computerId: target.computerId,
      context,
      account: options.account ?? null,
      current: target.current,
      end,
    };
    this.views.set(target.computerId, view);
    browser.on('close', () => end(1000, 'The viewer closed.'));
    const ending =
      target.mode === 'watch'
        ? 'The bot’s session on this computer ended.'
        : 'Your session on this computer ended.';
    watch = setInterval(() => {
      if (!target.current()) end(VIEW_CLOSE.ended, ending);
    }, this.checkMs);
    watch.unref();

    const attached = new Promise<WebSocket>((resolve, reject) => {
      refuse = reject;
      this.tickets.set(ticket, {
        workerId: target.workerId,
        computerId: target.computerId,
        expires: this.now() + this.ticketMs,
        attach: (ws) => {
          if (!step('worker_attached')) {
            ws.close(1000, 'The viewer closed.');
            return;
          }
          clearTimeout(expiry);
          worker = ws;
          resolve(ws);
        },
      });
      expiry = setTimeout(() => {
        if (state.phase === 'waiting_worker') refuse(new Error('view_ticket_expired'));
      }, this.ticketMs);
    });
    target.open(ticket).catch(() => {
      if (state.phase !== 'waiting_worker') return;
      refuse(new Error('view_open_failed'));
      end(1011, 'The computer could not open its screen.', 'open_failed');
    });
    try {
      worker = await attached;
    } catch {
      return end(1011, 'The computer could not open its screen.', 'open_failed');
    } finally {
      clearTimeout(expiry);
    }
    if (state.phase !== 'piping') {
      worker.close(1000, 'The viewer closed.');
      return;
    }
    const open = worker;
    open.on('error', () => open.terminate());
    open.on('close', () => end(1011, 'The computer closed its screen.'));
    browser.off('message', hold);
    for (const [data, binary] of early.splice(0)) open.send(data, { binary });
    let touched = Number.NEGATIVE_INFINITY;
    browser.on('message', (data, binary) => {
      if (open.readyState === WebSocket.OPEN) open.send(data, { binary });
      const at = this.now();
      if (at - touched < 1000) return;
      touched = at;
      target.input?.();
    });
    open.on('message', (data, binary) => {
      if (browser.readyState !== WebSocket.OPEN) return;
      if (browser.bufferedAmount > BACKLOG_BYTES)
        return end(1013, 'The screen fell too far behind. Open it again.');
      browser.send(data, { binary });
    });
  }

  worker(
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    workerId: string,
    ticket: string | null,
  ): boolean {
    const pending = ticket ? this.tickets.get(ticket) : undefined;
    if (!pending || pending.workerId !== workerId) return false;
    this.tickets.delete(ticket as string);
    if (pending.expires <= this.now()) return false;
    this.workers.handleUpgrade(req, socket, head, (ws) => pending.attach(ws));
    return true;
  }

  endContext(context: string): void {
    for (const view of [...this.views.values()])
      if (view.context === context)
        view.end(VIEW_CLOSE.forbidden, 'Sign in again to see this computer.');
  }

  close(): void {
    for (const view of [...this.views.values()]) view.end(1001, 'Botroom is stopping.');
    this.tickets.clear();
    this.browsers.close();
    this.workers.close();
  }
}

function fit(reason: string): string {
  let words = reason;
  while (Buffer.byteLength(words) > 123) words = words.slice(0, -1);
  return words;
}
const size = (data: RawData) =>
  Array.isArray(data)
    ? data.reduce((total, part) => total + part.length, 0)
    : data instanceof ArrayBuffer
      ? data.byteLength
      : data.length;
