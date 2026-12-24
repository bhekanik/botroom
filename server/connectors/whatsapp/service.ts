import { deriveDataKey } from '../../vault/index.ts';
import { createBaileysTransport } from './baileys-transport.ts';
import { WhatsAppDelivery } from './delivery.ts';
import { normalizeWhatsAppPhone, toWhatsAppJid } from './phone.ts';
import { WhatsAppSessionManager } from './session-manager.ts';
import { WhatsAppStore } from './store.ts';
import { WhatsAppError } from './types.ts';
import type {
  WhatsAppConnectionStatus,
  WhatsAppInboundMessage,
  WhatsAppOptions,
  WhatsAppOwnerInboundEvent,
  WhatsAppPairingMode,
  WhatsAppSendInput,
  WhatsAppSendMediaInput,
  WhatsAppSendMediaResult,
  WhatsAppSendResult,
  WhatsAppSettingsView,
} from './types.ts';

export { WhatsAppError };

const SALT = Buffer.from('botroom whatsapp auth', 'utf8');
const CONTEXT = Buffer.from('botroom/whatsapp-auth/v1 aes-256-gcm', 'utf8');
const MAX_INBOUND_AGE_MS = 15 * 60_000;
const MESSAGE_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

export class WhatsAppService {
  readonly store: WhatsAppStore;
  private readonly dataKey: Buffer | null;
  private readonly sessions: WhatsAppSessionManager;
  private readonly delivery: WhatsAppDelivery;
  private readonly autoConnect: boolean;
  private readonly rehearsal: boolean;
  private readonly now: () => number;
  private readonly onChange: (account: string) => void;
  private readonly onLog: (message: string) => void;
  private inboundHandler: ((event: WhatsAppOwnerInboundEvent) => Promise<void> | void) | null;
  private readonly typingCounts = new Map<string, number>();

  constructor(options: WhatsAppOptions) {
    this.store = new WhatsAppStore(options.db);
    this.dataKey = options.secret
      ? deriveDataKey(options.secret, { salt: SALT, context: CONTEXT })
      : null;
    this.rehearsal = options.rehearsal ?? false;
    this.autoConnect = this.rehearsal ? false : (options.autoConnect ?? true);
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
    this.delivery = new WhatsAppDelivery({
      store: this.store,
      sessions: this.sessions,
      chunkDelayMs: options.chunkDelayMs ?? 300,
      reconnectWaitMs: options.reconnectWaitMs ?? 8_000,
      now: this.now,
    });
  }

  get available(): boolean {
    return this.dataKey !== null;
  }

  setInboundHandler(handler: (event: WhatsAppOwnerInboundEvent) => Promise<void> | void): void {
    this.inboundHandler = handler;
  }

  init(): void {
    if (this.rehearsal || this.sessions.isClosed) return;
    this.store.resetStalePairing(this.now());
    if (!this.autoConnect || !this.dataKey) return;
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

  isConnected = (account: string): boolean => this.view(account).connected;
  ownerPhoneOf = (account: string): string | null =>
    this.store.getConnection(account)?.ownerPhone || null;
  defaultBotIdOf = (account: string): string | null =>
    this.store.getConnection(account)?.defaultBotId ?? null;
  findMessage = (account: string, waMessageId: string) =>
    this.store.findMessage(account, waMessageId);
  latestBotId = (account: string): string | null => this.store.latestBotId(account);
  hasOutboundSince = (account: string, chatId: string, sinceMs: number): boolean =>
    this.store.hasOutboundSince(account, chatId, sinceMs);
  hasOutboundForRun = (account: string, chatId: string, runId: string, sinceMs?: number): boolean =>
    this.store.hasOutboundForRun(account, chatId, runId, sinceMs);
  recordInboundRouting = (
    account: string,
    waMessageId: string,
    botId: string,
    chatId: string,
  ): void => this.store.assignMessageRoute(account, waMessageId, botId, chatId);
  pruneMessages = (maxAgeMs = MESSAGE_RETENTION_MS): number =>
    this.store.pruneMessages(this.now() - maxAgeMs);

  async startPairing(
    account: string,
    input: { ownerPhone: string; mode?: WhatsAppPairingMode; botPhone?: string },
  ): Promise<WhatsAppSettingsView> {
    this.assertNotRehearsal();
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
    rt.restartBurst = 0;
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
    const live = this.sessions.accounts.get(account);
    if (live?.status === 'connected' && live.session?.warmLid) {
      void live.session.warmLid(toWhatsAppJid(nextOwnerPhone)).catch(() => {});
    }
    this.emit(account);
    return this.view(account);
  }

  async sendTest(account: string): Promise<WhatsAppSendResult> {
    return this.sendToOwner(account, {
      message: 'Botroom is connected to WhatsApp. You can reply here or message any bot directly.',
      priority: 'tool',
    });
  }

  async beginTyping(account: string): Promise<void> {
    const next = (this.typingCounts.get(account) ?? 0) + 1;
    this.typingCounts.set(account, next);
    await this.setPresence(account, 'composing');
  }

  async endTyping(account: string): Promise<void> {
    const current = this.typingCounts.get(account) ?? 0;
    if (current <= 1) {
      this.typingCounts.delete(account);
      await this.setPresence(account, 'paused');
    } else {
      this.typingCounts.set(account, current - 1);
    }
  }

  async setPresence(account: string, state: 'composing' | 'paused'): Promise<void> {
    if (this.rehearsal) return;
    const row = this.store.getConnection(account);
    const live = this.sessions.accounts.get(account);
    if (!row?.ownerPhone || !live?.session || live.status !== 'connected') return;
    await live.session.sendPresence?.(toWhatsAppJid(row.ownerPhone), state);
  }

  async sendReaction(
    account: string,
    target: { jid: string; waMessageId: string },
    emoji: string,
  ): Promise<void> {
    if (this.rehearsal) return;
    const live = this.sessions.accounts.get(account);
    if (!live?.session || live.status !== 'connected') return;
    await live.session.sendReaction?.(target.jid, target.waMessageId, emoji);
  }

  async disconnect(
    account: string,
    options: { logout?: boolean } = {},
  ): Promise<WhatsAppSettingsView> {
    const live = this.sessions.accounts.get(account);
    const shouldLogout = options.logout !== false && live?.status !== 'pairing';
    await this.sessions.stop(account, shouldLogout);
    this.typingCounts.delete(account);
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
    this.assertNotRehearsal();
    return this.delivery.sendText(account, input);
  }

  async sendMediaToOwner(
    account: string,
    input: WhatsAppSendMediaInput,
  ): Promise<WhatsAppSendMediaResult> {
    this.assertNotRehearsal();
    return this.delivery.sendMedia(account, input);
  }

  async close(): Promise<void> {
    this.typingCounts.clear();
    await this.sessions.closeAll();
  }

  private assertNotRehearsal(): void {
    if (this.rehearsal) {
      throw new WhatsAppError('WhatsApp network actions are disabled during rehearsal.', {
        status: 503,
        code: 'rehearsal',
      });
    }
  }

  private handleInbound(account: string, message: WhatsAppInboundMessage): void {
    const row = this.store.getConnection(account);
    if (!row?.ownerPhone || !message.senderPhone) return;
    if (message.senderPhone !== row.ownerPhone) return;
    const text = message.text.trim();
    const media = message.media ?? null;
    if (!text && !media) return;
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
    void this.sessions.accounts
      .get(account)
      ?.session?.markRead?.(message.senderJid, message.waMessageId)
      .catch(() => {});

    if (!this.inboundHandler) return;
    void Promise.resolve(
      this.inboundHandler({
        account,
        waMessageId: message.waMessageId,
        senderJid: message.senderJid,
        senderPhone: message.senderPhone,
        text,
        quotedMessageId: message.quotedMessageId,
        quotedText: message.quotedText ?? null,
        media,
      }),
    ).catch((error) => {
      this.onLog(
        `WhatsApp inbound failed for ${account}: ${error instanceof Error ? error.message : String(error)}`,
      );
    });
  }

  private emit(account: string): void {
    try {
      this.onChange(account);
    } catch {}
  }
}
