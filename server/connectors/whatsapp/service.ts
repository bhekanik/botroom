import { deriveDataKey } from '../../vault/index.ts';
import { createBaileysTransport } from './baileys-transport.ts';
import {
  chunkWhatsAppText,
  formatWhatsAppMessage,
  normalizeWhatsAppPhone,
  toWhatsAppJid,
} from './phone.ts';
import { WhatsAppSessionManager } from './session-manager.ts';
import { WhatsAppStore } from './store.ts';
import type {
  WhatsAppConnectionStatus,
  WhatsAppInboundMessage,
  WhatsAppOptions,
  WhatsAppOwnerInboundEvent,
  WhatsAppPairingMode,
  WhatsAppSendInput,
  WhatsAppSendResult,
  WhatsAppSettingsView,
} from './types.ts';

const SALT = Buffer.from('botroom whatsapp auth', 'utf8');
const CONTEXT = Buffer.from('botroom/whatsapp-auth/v1 aes-256-gcm', 'utf8');
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_SENDS = 6;
const MAX_INBOUND_AGE_MS = 15 * 60_000;

export class WhatsAppError extends Error {
  declare status: number;
  declare code: string;
  constructor(
    message: string,
    { status = 400, code = 'bad_request' }: { status?: number; code?: string } = {},
  ) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export class WhatsAppService {
  readonly store: WhatsAppStore;
  private readonly dataKey: Buffer | null;
  private readonly sessions: WhatsAppSessionManager;
  private readonly autoConnect: boolean;
  private readonly chunkDelayMs: number;
  private readonly reconnectWaitMs: number;
  private readonly now: () => number;
  private readonly onChange: (account: string) => void;
  private readonly onLog: (message: string) => void;
  private inboundHandler: ((event: WhatsAppOwnerInboundEvent) => Promise<void> | void) | null;
  private readonly sendLog = new Map<string, number[]>();

  constructor(options: WhatsAppOptions) {
    this.store = new WhatsAppStore(options.db);
    this.dataKey = options.secret
      ? deriveDataKey(options.secret, { salt: SALT, context: CONTEXT })
      : null;
    this.autoConnect = options.autoConnect ?? true;
    this.chunkDelayMs = options.chunkDelayMs ?? 300;
    this.reconnectWaitMs = options.reconnectWaitMs ?? 8_000;
    this.now = options.now ?? Date.now;
    this.onChange = options.onChange ?? (() => {});
    this.onLog = options.onLog ?? (() => {});
    this.inboundHandler = options.onInbound ?? null;
    this.sessions = new WhatsAppSessionManager({
      store: this.store,
      dataKey: this.dataKey,
      transport: options.transport ?? createBaileysTransport(),
      now: this.now,
      emit: (account) => this.emit(account),
      onInbound: (account, message) => this.handleInbound(account, message),
      makeError: (message, status, code) => new WhatsAppError(message, { status, code }),
      log: (message) => this.onLog(message),
    });
  }

  get available(): boolean {
    return this.dataKey !== null;
  }

  setInboundHandler(handler: (event: WhatsAppOwnerInboundEvent) => Promise<void> | void): void {
    this.inboundHandler = handler;
  }

  init(): void {
    if (!this.autoConnect || !this.dataKey || this.sessions.isClosed) return;
    for (const row of this.store.listAutoConnectAccounts()) {
      void this.sessions.connect(row.account, { pairing: false }).catch((error) => {
        this.onLog(
          `WhatsApp reconnect failed for ${row.account}: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
    }
  }

  view(account: string): WhatsAppSettingsView {
    const row = this.store.getConnection(account);
    const live = this.sessions.accounts.get(account);
    const status: WhatsAppConnectionStatus = live?.status ?? row?.status ?? 'disconnected';
    return {
      storage: this.available,
      connected: status === 'connected',
      status,
      ownerPhone: row?.ownerPhone || null,
      botPhone: row?.botPhone ?? null,
      defaultBotId: row?.defaultBotId ?? null,
      qr: status === 'pairing' ? (live?.qr ?? null) : null,
      pairingCode: status === 'pairing' ? (live?.pairingCode ?? null) : null,
      pairingMode: status === 'pairing' ? (live?.pairingMode ?? null) : null,
      lastError: row?.lastError ?? null,
      lastConnectedAt:
        row?.lastConnectedAt != null ? new Date(row.lastConnectedAt).toISOString() : null,
      lastMessageAt: row?.lastMessageAt != null ? new Date(row.lastMessageAt).toISOString() : null,
    };
  }

  isConnected(account: string): boolean {
    return this.view(account).connected;
  }

  ownerPhoneOf(account: string): string | null {
    return this.store.getConnection(account)?.ownerPhone || null;
  }

  defaultBotIdOf(account: string): string | null {
    return this.store.getConnection(account)?.defaultBotId ?? null;
  }

  findMessage(account: string, waMessageId: string) {
    return this.store.findMessage(account, waMessageId);
  }

  latestBotId(account: string): string | null {
    return this.store.latestBotId(account);
  }

  hasOutboundSince(account: string, chatId: string, sinceMs: number): boolean {
    return this.store.hasOutboundSince(account, chatId, sinceMs);
  }

  async startPairing(
    account: string,
    input: { ownerPhone: string; mode?: WhatsAppPairingMode; botPhone?: string },
  ): Promise<WhatsAppSettingsView> {
    if (!this.dataKey) {
      throw new WhatsAppError(
        'WhatsApp setup needs the server secret (BETTER_AUTH_SECRET) so credentials can be encrypted.',
        { status: 503, code: 'unavailable' },
      );
    }
    const ownerPhone = normalizeWhatsAppPhone(input.ownerPhone, 'Your WhatsApp number');
    const mode: WhatsAppPairingMode = input.mode === 'code' ? 'code' : 'qr';
    const botPhone =
      mode === 'code' ? normalizeWhatsAppPhone(input.botPhone, 'Bot WhatsApp number') : null;
    if (botPhone && botPhone === ownerPhone) {
      throw new WhatsAppError(
        'Use the dedicated bot number for pairing, not your personal WhatsApp number.',
        { status: 400, code: 'invalid_input' },
      );
    }

    await this.sessions.stop(account, false);
    this.store.clearAuthState(account);
    this.store.upsertConnection(
      account,
      { ownerPhone, botPhone, botJid: null, status: 'pairing', lastError: null },
      this.now(),
    );
    const rt = this.sessions.ensure(account);
    rt.status = 'pairing';
    rt.qr = null;
    rt.pairingCode = null;
    rt.pairingMode = mode;
    rt.pairingBotPhone = botPhone;
    rt.reconnectAttempts = 0;
    rt.decryptErrors = 0;
    this.emit(account);
    await this.sessions.connect(account, { pairing: true, pairingBotPhone: botPhone });
    return this.view(account);
  }

  updateOwnerPhone(
    account: string,
    input: { ownerPhone?: string; defaultBotId?: string | null },
  ): WhatsAppSettingsView {
    const existing = this.store.getConnection(account);
    const nextOwnerPhone =
      input.ownerPhone !== undefined
        ? normalizeWhatsAppPhone(input.ownerPhone, 'Your WhatsApp number')
        : existing?.ownerPhone;
    if (!nextOwnerPhone) {
      throw new WhatsAppError('Your WhatsApp number is required.', {
        status: 400,
        code: 'invalid_input',
      });
    }
    if (existing?.botPhone && existing.botPhone === nextOwnerPhone) {
      throw new WhatsAppError(
        'Your personal WhatsApp number must differ from the linked bot number.',
        { status: 400, code: 'invalid_input' },
      );
    }
    const patch: {
      ownerPhone: string;
      defaultBotId?: string | null;
      status?: WhatsAppConnectionStatus;
      lastError?: string | null;
    } = { ownerPhone: nextOwnerPhone };
    if (input.defaultBotId !== undefined) {
      patch.defaultBotId = input.defaultBotId?.trim() || null;
    }
    if (!existing) {
      patch.status = 'disconnected';
      patch.lastError = null;
    }
    this.store.upsertConnection(account, patch, this.now());
    this.emit(account);
    return this.view(account);
  }

  async sendTest(account: string): Promise<WhatsAppSendResult> {
    return this.sendToOwner(account, {
      message: 'Botroom is connected to WhatsApp. You can reply here or message any bot directly.',
    });
  }

  async setPresence(account: string, state: 'composing' | 'paused'): Promise<void> {
    const row = this.store.getConnection(account);
    const live = this.sessions.accounts.get(account);
    if (!row?.ownerPhone || !live?.session || live.status !== 'connected') return;
    await live.session.sendPresence?.(toWhatsAppJid(row.ownerPhone), state);
  }

  async disconnect(
    account: string,
    options: { logout?: boolean } = {},
  ): Promise<WhatsAppSettingsView> {
    await this.sessions.stop(account, options.logout !== false);
    this.store.clearAuthState(account);
    if (this.store.getConnection(account)) {
      this.store.upsertConnection(
        account,
        { status: 'disconnected', botPhone: null, botJid: null, lastError: null },
        this.now(),
      );
    }
    this.emit(account);
    return this.view(account);
  }

  async sendToOwner(account: string, input: WhatsAppSendInput): Promise<WhatsAppSendResult> {
    const row = this.store.getConnection(account);
    if (!row || !row.ownerPhone) {
      throw new WhatsAppError(
        'WhatsApp is not set up for this account. Open Settings → Tools → WhatsApp to link your bot number.',
        { status: 400, code: 'not_configured' },
      );
    }
    const text = typeof input.message === 'string' ? input.message.trim() : '';
    if (!text) {
      throw new WhatsAppError('Message text is required.', { status: 400, code: 'invalid_input' });
    }
    const rt = this.sessions.accounts.get(account);
    if (!rt?.session || rt.status !== 'connected') {
      if (rt && (rt.status === 'connecting' || rt.status === 'reconnecting')) {
        await this.sessions.waitForOpen(rt, this.reconnectWaitMs);
      } else {
        throw new WhatsAppError(
          row.status === 'logged_out'
            ? 'WhatsApp was logged out. Open Settings → Tools → WhatsApp to link it again.'
            : 'WhatsApp is not connected right now. Check Settings → Tools → WhatsApp.',
          { status: 503, code: 'not_connected' },
        );
      }
    }
    const live = this.sessions.accounts.get(account);
    if (!live?.session || live.status !== 'connected') {
      throw new WhatsAppError(
        'WhatsApp is still reconnecting. Try again in a moment or check Settings → Tools → WhatsApp.',
        { status: 503, code: 'not_connected' },
      );
    }

    this.checkRateLimit(account);
    const formatted = formatWhatsAppMessage(text, {
      botName: input.botName,
      chatUrl: input.chatUrl,
    });
    const chunks = chunkWhatsAppText(formatted);
    const jid = toWhatsAppJid(row.ownerPhone);
    const messageIds: string[] = [];
    for (let index = 0; index < chunks.length; index++) {
      if (index > 0 && this.chunkDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.chunkDelayMs));
      }
      const waId = await live.session.sendText(jid, chunks[index]!);
      if (waId) messageIds.push(waId);
      this.store.recordMessage({
        account,
        botId: input.botId ?? null,
        chatId: input.chatId ?? null,
        waMessageId: waId,
        direction: 'outbound',
        createdAt: this.now(),
      });
    }
    this.store.upsertConnection(
      account,
      { lastMessageAt: this.now(), lastError: null },
      this.now(),
    );
    this.emit(account);
    return {
      status: 'sent',
      to: row.ownerPhone,
      from: row.botPhone ?? null,
      chunks: chunks.length,
      messageIds,
    };
  }

  async close(): Promise<void> {
    await this.sessions.closeAll();
  }

  private handleInbound(account: string, message: WhatsAppInboundMessage): void {
    const row = this.store.getConnection(account);
    if (!row?.ownerPhone || !message.senderPhone) return;
    if (message.senderPhone !== row.ownerPhone) return;
    const text = message.text.trim();
    if (!text) return;
    const now = this.now();
    if (message.timestampMs !== null && now - message.timestampMs > MAX_INBOUND_AGE_MS) return;
    if (this.store.hasMessage(account, message.waMessageId)) return;

    const quoted = message.quotedMessageId
      ? this.store.findMessage(account, message.quotedMessageId)
      : null;
    this.store.recordMessage({
      account,
      botId: quoted?.botId ?? null,
      chatId: quoted?.chatId ?? null,
      waMessageId: message.waMessageId,
      direction: 'inbound',
      createdAt: now,
    });
    this.store.upsertConnection(account, { lastMessageAt: now }, now);
    this.emit(account);
    void this.sessions.accounts
      .get(account)
      ?.session?.markRead?.(message.senderJid, message.waMessageId)
      .catch(() => {});

    if (!this.inboundHandler) return;
    void Promise.resolve(
      this.inboundHandler({
        account,
        waMessageId: message.waMessageId,
        senderPhone: message.senderPhone,
        text,
        quotedMessageId: message.quotedMessageId,
      }),
    ).catch((error) => {
      this.onLog(
        `WhatsApp inbound failed for ${account}: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
  }

  private checkRateLimit(account: string): void {
    const now = this.now();
    const recent = (this.sendLog.get(account) ?? []).filter((ts) => now - ts < RATE_WINDOW_MS);
    if (recent.length >= RATE_MAX_SENDS) {
      throw new WhatsAppError(
        'WhatsApp rate limit reached (6 messages per minute). Wait a moment before sending another message.',
        { status: 429, code: 'rate_limited' },
      );
    }
    recent.push(now);
    this.sendLog.set(account, recent);
  }

  private emit(account: string): void {
    try {
      this.onChange(account);
    } catch {}
  }
}
