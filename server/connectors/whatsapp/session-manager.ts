import { createEncryptedWhatsAppAuthState } from './auth-store.ts';
import { phoneDigits, toWhatsAppJid } from './phone.ts';
import type { WhatsAppStore } from './store.ts';
import type {
  WhatsAppConnectionStatus,
  WhatsAppInboundAction,
  WhatsAppInboundMessage,
  WhatsAppPairingMode,
  WhatsAppTransport,
  WhatsAppTransportSession,
} from './types.ts';

const MAX_RECONNECT_ATTEMPTS = 12;
const MAX_RESTART_REQUIRED_BURST = 6;
const INITIAL_BACKOFF_MS = 2_000;
const MAX_BACKOFF_MS = 30_000;
const SLOW_RECOVERY_MS = 5 * 60_000;
const MAX_DECRYPT_ERRORS = 12;

export type AccountRuntime = {
  generation: number;
  session: WhatsAppTransportSession | null;
  status: WhatsAppConnectionStatus;
  qr: string | null;
  pairingCode: string | null;
  pairingMode: WhatsAppPairingMode | null;
  pairingBotPhone: string | null;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  reconnectAttempts: number;
  restartBurst: number;
  decryptErrors: number;
  openWaiters: Array<{ resolve: () => void; reject: (error: Error) => void }>;
};

export class WhatsAppSessionManager {
  readonly accounts = new Map<string, AccountRuntime>();
  private readonly store: WhatsAppStore;
  private readonly dataKey: Buffer | null;
  private readonly transport: WhatsAppTransport;
  private readonly now: () => number;
  private readonly emit: (account: string) => void;
  private readonly onInbound: (account: string, message: WhatsAppInboundMessage) => void;
  private readonly onAction: (account: string, action: WhatsAppInboundAction) => void;
  private readonly onOpened: (account: string) => void;
  private readonly loadMessage: (account: string, waMessageId: string) => string | null;
  private readonly makeError: (message: string, status: number, code?: string) => Error;
  private readonly log: (message: string) => void;
  private closed = false;

  constructor(options: {
    store: WhatsAppStore;
    dataKey: Buffer | null;
    transport: WhatsAppTransport;
    now: () => number;
    emit: (account: string) => void;
    onInbound: (account: string, message: WhatsAppInboundMessage) => void;
    onAction: (account: string, action: WhatsAppInboundAction) => void;
    onOpened: (account: string) => void;
    loadMessage: (account: string, waMessageId: string) => string | null;
    makeError: (message: string, status: number, code?: string) => Error;
    log?: (message: string) => void;
  }) {
    this.store = options.store;
    this.dataKey = options.dataKey;
    this.transport = options.transport;
    this.now = options.now;
    this.emit = options.emit;
    this.onInbound = options.onInbound;
    this.onAction = options.onAction;
    this.onOpened = options.onOpened;
    this.loadMessage = options.loadMessage;
    this.makeError = options.makeError;
    this.log = options.log ?? (() => {});
  }

  get isClosed(): boolean {
    return this.closed;
  }

  ensure(account: string): AccountRuntime {
    let rt = this.accounts.get(account);
    if (!rt) {
      rt = {
        generation: 0,
        session: null,
        status: 'disconnected',
        qr: null,
        pairingCode: null,
        pairingMode: null,
        pairingBotPhone: null,
        reconnectTimer: null,
        reconnectAttempts: 0,
        restartBurst: 0,
        decryptErrors: 0,
        openWaiters: [],
      };
      this.accounts.set(account, rt);
    }
    return rt;
  }

  async stop(account: string, logout: boolean): Promise<void> {
    const rt = this.accounts.get(account);
    if (!rt) return;
    rt.generation += 1;
    if (rt.reconnectTimer) {
      clearTimeout(rt.reconnectTimer);
      rt.reconnectTimer = null;
    }
    const session = rt.session;
    rt.session = null;
    rt.status = 'disconnected';
    rt.qr = null;
    rt.pairingCode = null;
    rt.pairingMode = null;
    rt.pairingBotPhone = null;
    rt.reconnectAttempts = 0;
    rt.restartBurst = 0;
    this.rejectWaiters(rt, this.makeError('WhatsApp disconnected.', 503));
    if (session) {
      if (logout) await session.logout();
      else await session.close();
    }
  }

  async connect(
    account: string,
    options: { pairing: boolean; pairingBotPhone?: string | null },
  ): Promise<void> {
    if (this.closed || !this.dataKey) return;
    const rt = this.ensure(account);
    rt.generation += 1;
    const generation = rt.generation;
    if (rt.reconnectTimer) {
      clearTimeout(rt.reconnectTimer);
      rt.reconnectTimer = null;
    }
    if (rt.session) {
      const prior = rt.session;
      rt.session = null;
      await prior.close();
    }
    rt.status = options.pairing ? 'pairing' : 'connecting';
    this.store.upsertConnection(account, { status: rt.status, lastError: null }, this.now());
    this.emit(account);

    let authBundle;
    try {
      authBundle = createEncryptedWhatsAppAuthState({
        db: this.store.db,
        dataKey: this.dataKey,
        account,
        now: this.now,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      rt.status = 'error';
      this.store.upsertConnection(account, { status: 'error', lastError: message }, this.now());
      this.emit(account);
      return;
    }

    const isLinked = () =>
      Boolean(authBundle.state.creds.registered || authBundle.state.creds.me?.id);
    let session: WhatsAppTransportSession;
    try {
      session = await this.transport.connect({
        account,
        auth: authBundle.state,
        saveCreds: authBundle.saveCreds,
        pairingPhoneDigits:
          options.pairing && options.pairingBotPhone ? phoneDigits(options.pairingBotPhone) : null,
        loadMessage: (waMessageId) => this.loadMessage(account, waMessageId),
        handlers: {
          onQr: (qr) => {
            if (this.closed || rt.generation !== generation) return;
            rt.status = 'pairing';
            rt.qr = qr;
            rt.pairingCode = null;
            rt.pairingMode = 'qr';
            this.store.upsertConnection(
              account,
              { status: 'pairing', lastError: null },
              this.now(),
            );
            this.emit(account);
          },
          onPairingCode: (code) => {
            if (this.closed || rt.generation !== generation) return;
            rt.status = 'pairing';
            rt.pairingCode = code;
            rt.qr = null;
            rt.pairingMode = 'code';
            this.store.upsertConnection(
              account,
              { status: 'pairing', lastError: null },
              this.now(),
            );
            this.emit(account);
          },
          onOpen: ({ botJid, botPhone }) => {
            if (this.closed || rt.generation !== generation) return;
            const resolvedBotPhone = botPhone ?? rt.pairingBotPhone ?? null;
            const existing = this.store.getConnection(account);
            if (
              resolvedBotPhone &&
              existing?.ownerPhone &&
              resolvedBotPhone === existing.ownerPhone
            ) {
              const selfMsg =
                'You linked your personal WhatsApp number instead of a dedicated bot number. Unlink and scan with the bots’ own number.';
              this.log(`WhatsApp ${account}: rejected self-pairing (${resolvedBotPhone})`);
              rt.generation += 1;
              const activeSession = rt.session;
              rt.session = null;
              rt.status = 'error';
              rt.qr = null;
              rt.pairingCode = null;
              rt.pairingMode = null;
              this.store.clearAuthState(account);
              this.store.upsertConnection(
                account,
                {
                  status: 'error',
                  botPhone: null,
                  botJid: null,
                  lastError: selfMsg,
                },
                this.now(),
              );
              this.rejectWaiters(rt, this.makeError(selfMsg, 400, 'self_pairing'));
              this.emit(account);
              void activeSession?.logout().catch(() => {});
              return;
            }
            rt.status = 'connected';
            rt.qr = null;
            rt.pairingCode = null;
            rt.pairingMode = null;
            rt.reconnectAttempts = 0;
            rt.restartBurst = 0;
            rt.decryptErrors = 0;
            this.store.upsertConnection(
              account,
              {
                status: 'connected',
                botJid,
                botPhone: resolvedBotPhone ?? undefined,
                lastError: null,
                lastConnectedAt: this.now(),
              },
              this.now(),
            );
            this.resolveWaiters(rt);
            this.emit(account);
            this.onOpened(account);
            if (existing?.ownerPhone) {
              void rt.session?.warmLid?.(toWhatsAppJid(existing.ownerPhone)).catch(() => {});
            }
          },
          onClose: ({ kind, reason }) => {
            if (this.closed || rt.generation !== generation) return;
            this.handleClose(account, rt, generation, kind, reason, isLinked());
          },
          onLog: (text) => {
            if (rt.generation === generation) this.log(`WhatsApp ${account}: ${text}`);
          },
          onDecryptError: () => {
            if (this.closed || rt.generation !== generation) return;
            rt.decryptErrors += 1;
            if (rt.decryptErrors >= MAX_DECRYPT_ERRORS) {
              this.store.upsertConnection(
                account,
                {
                  lastError:
                    'WhatsApp reported repeated encryption errors. Disconnect and pair again if messages stop arriving.',
                },
                this.now(),
              );
              this.emit(account);
            }
          },
          onInboundMessage: (message) => {
            if (this.closed || rt.generation !== generation) return;
            this.onInbound(account, message);
          },
          onInboundAction: (action) => {
            if (this.closed || rt.generation !== generation) return;
            this.onAction(account, action);
          },
        },
      });
    } catch (error) {
      if (this.closed || rt.generation !== generation) return;
      const reason = error instanceof Error ? error.message : String(error);
      this.log(`WhatsApp ${account}: transport connect failed: ${reason}`);
      this.handleClose(account, rt, generation, 'transient', reason, isLinked());
      return;
    }

    if (this.closed || rt.generation !== generation) {
      await session.close();
      return;
    }
    rt.session = session;
    if (this.accounts.get(account)?.status === 'connected') {
      const ownerPhone = this.store.getConnection(account)?.ownerPhone;
      if (ownerPhone) void session.warmLid?.(toWhatsAppJid(ownerPhone)).catch(() => {});
    }
  }

  waitForOpen(rt: AccountRuntime, timeoutMs: number): Promise<void> {
    if (rt.status === 'connected' && rt.session) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const waiter = {
        resolve: () => {
          clearTimeout(timer);
          resolve();
        },
        reject: (error: Error) => {
          clearTimeout(timer);
          reject(error);
        },
      };
      const timer = setTimeout(() => {
        rt.openWaiters = rt.openWaiters.filter((item) => item !== waiter);
        reject(
          this.makeError(
            'WhatsApp did not finish reconnecting in time. Try again in a moment.',
            503,
            'reconnect_timeout',
          ),
        );
      }, timeoutMs);
      timer.unref();
      rt.openWaiters.push(waiter);
    });
  }

  async closeAll(): Promise<void> {
    this.closed = true;
    const active = [...this.accounts.keys()];
    await Promise.all(active.map((account) => this.stop(account, false)));
    this.accounts.clear();
  }

  private scheduleReconnect(
    account: string,
    rt: AccountRuntime,
    generation: number,
    delayMs: number,
  ): void {
    const jitter = delayMs > 0 ? Math.round(delayMs * (0.75 + Math.random() * 0.5)) : 0;
    rt.reconnectTimer = setTimeout(() => {
      rt.reconnectTimer = null;
      if (this.closed || rt.generation !== generation) return;
      void this.connect(account, { pairing: false }).catch(() => {});
    }, jitter);
    rt.reconnectTimer.unref();
  }

  private handleClose(
    account: string,
    rt: AccountRuntime,
    generation: number,
    kind: string,
    reason: string,
    linked: boolean,
  ): void {
    rt.session = null;
    rt.qr = null;
    rt.pairingCode = null;
    if (kind === 'logged_out') {
      this.store.clearAuthState(account);
      rt.status = 'logged_out';
      const message = 'WhatsApp logged out this linked device. Pair it again in Settings.';
      this.store.upsertConnection(
        account,
        {
          status: 'logged_out',
          botPhone: null,
          botJid: null,
          lastError: message,
        },
        this.now(),
      );
      this.rejectWaiters(rt, this.makeError(message, 503));
      this.emit(account);
      return;
    }
    if (kind === 'connection_replaced') {
      rt.status = 'error';
      const message = 'Another session replaced this WhatsApp connection. Reconnect to resume.';
      this.store.upsertConnection(account, { status: 'error', lastError: message }, this.now());
      this.rejectWaiters(rt, this.makeError(message, 503));
      this.emit(account);
      return;
    }
    if (kind === 'restart_required') {
      rt.restartBurst += 1;
      if (rt.restartBurst <= MAX_RESTART_REQUIRED_BURST) {
        rt.status = 'reconnecting';
        this.store.upsertConnection(
          account,
          { status: 'reconnecting', lastError: null },
          this.now(),
        );
        this.emit(account);
        if (rt.restartBurst === 1) {
          void this.connect(account, { pairing: false }).catch(() => {});
        } else {
          this.scheduleReconnect(account, rt, generation, INITIAL_BACKOFF_MS * rt.restartBurst);
        }
        return;
      }
    }
    if (!linked && rt.status === 'pairing') {
      this.store.clearAuthState(account);
      rt.status = 'error';
      const message =
        kind === 'version_outdated'
          ? 'WhatsApp rejected the web protocol version (405). Try pairing again.'
          : `WhatsApp pairing ended before the phone finished linking (${reason || 'connection closed'}). Start again, then enter the new code or scan the new QR code within two minutes.`;
      this.store.upsertConnection(account, { status: 'error', lastError: message }, this.now());
      this.emit(account);
      return;
    }
    if (rt.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      rt.status = 'error';
      const message =
        kind === 'version_outdated'
          ? 'WhatsApp rejected the web protocol version (405). Reconnect or update Botroom.'
          : `WhatsApp disconnected repeatedly: ${reason}`;
      this.store.upsertConnection(account, { status: 'error', lastError: message }, this.now());
      this.rejectWaiters(rt, this.makeError(message, 503));
      this.emit(account);
      this.scheduleReconnect(account, rt, generation, SLOW_RECOVERY_MS);
      return;
    }
    rt.reconnectAttempts += 1;
    rt.status = 'reconnecting';
    this.store.upsertConnection(
      account,
      {
        status: 'reconnecting',
        lastError:
          kind === 'version_outdated'
            ? 'WhatsApp web version mismatch (405). Retrying with a fresh version check.'
            : reason,
      },
      this.now(),
    );
    this.emit(account);
    const delay = Math.min(
      MAX_BACKOFF_MS,
      Math.round(INITIAL_BACKOFF_MS * Math.pow(1.8, rt.reconnectAttempts - 1)),
    );
    this.scheduleReconnect(account, rt, generation, delay);
  }

  private resolveWaiters(rt: AccountRuntime): void {
    const waiters = rt.openWaiters.splice(0);
    for (const waiter of waiters) waiter.resolve();
  }

  private rejectWaiters(rt: AccountRuntime, error: Error): void {
    const waiters = rt.openWaiters.splice(0);
    for (const waiter of waiters) waiter.reject(error);
  }
}
