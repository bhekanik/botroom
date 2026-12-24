import { buildOutboundMediaPlan } from './media-mime.ts';
import { chunkWhatsAppText, formatWhatsAppMessage, toWhatsAppJid } from './phone.ts';
import type { WhatsAppSessionManager } from './session-manager.ts';
import type { WhatsAppStore } from './store.ts';
import { WhatsAppError } from './types.ts';
import type {
  WhatsAppConnectionStatus,
  WhatsAppSendInput,
  WhatsAppSendMediaInput,
  WhatsAppSendMediaResult,
  WhatsAppSendPriority,
  WhatsAppSendResult,
  WhatsAppTransportSession,
} from './types.ts';

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_TOOL_SENDS = 6;
const RATE_MAX_REPLY_SENDS = 12;

export class WhatsAppDelivery {
  private readonly store: WhatsAppStore;
  private readonly sessions: WhatsAppSessionManager;
  private readonly chunkDelayMs: number;
  private readonly reconnectWaitMs: number;
  private readonly now: () => number;
  private readonly toolSendLog = new Map<string, number[]>();
  private readonly replySendLog = new Map<string, number[]>();
  private readonly sendChains = new Map<string, Promise<void>>();

  constructor(options: {
    store: WhatsAppStore;
    sessions: WhatsAppSessionManager;
    chunkDelayMs: number;
    reconnectWaitMs: number;
    now: () => number;
  }) {
    this.store = options.store;
    this.sessions = options.sessions;
    this.chunkDelayMs = options.chunkDelayMs;
    this.reconnectWaitMs = options.reconnectWaitMs;
    this.now = options.now;
  }

  sendText(account: string, input: WhatsAppSendInput): Promise<WhatsAppSendResult> {
    return this.enqueue(account, () => this.sendTextSerialized(account, input));
  }

  sendMedia(account: string, input: WhatsAppSendMediaInput): Promise<WhatsAppSendMediaResult> {
    return this.enqueue(account, () => this.sendMediaSerialized(account, input));
  }

  private enqueue<T>(account: string, task: () => Promise<T>): Promise<T> {
    const prior = this.sendChains.get(account) ?? Promise.resolve();
    const run = prior.catch(() => {}).then(task);
    const tail = run.then(
      () => {},
      () => {},
    );
    this.sendChains.set(account, tail);
    void tail.finally(() => {
      if (this.sendChains.get(account) === tail) this.sendChains.delete(account);
    });
    return run;
  }

  private requireOwner(account: string) {
    const row = this.store.getConnection(account);
    if (!row?.ownerPhone) {
      throw new WhatsAppError(
        'WhatsApp is not set up for this account. Open Settings → Tools → WhatsApp to link your bot number.',
        { status: 400, code: 'not_configured' },
      );
    }
    return row;
  }

  private async ensureLiveSession(account: string, rowStatus: WhatsAppConnectionStatus) {
    const rt = this.sessions.accounts.get(account);
    if (!rt?.session || rt.status !== 'connected') {
      if (rt && (rt.status === 'connecting' || rt.status === 'reconnecting')) {
        await this.sessions.waitForOpen(rt, this.reconnectWaitMs);
      } else {
        throw new WhatsAppError(
          rowStatus === 'logged_out'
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
    return live.session;
  }

  private async sendTextSerialized(
    account: string,
    input: WhatsAppSendInput,
  ): Promise<WhatsAppSendResult> {
    const row = this.requireOwner(account);
    const text = typeof input.message === 'string' ? input.message.trim() : '';
    if (!text) {
      throw new WhatsAppError('Message text is required.', { status: 400, code: 'invalid_input' });
    }
    await this.ensureLiveSession(account, row.status);
    this.checkRateLimit(account, input.priority ?? 'tool');
    const formatted = formatWhatsAppMessage(text, {
      botName: input.botName,
      chatUrl: input.chatUrl,
      includeLink: input.includeLink,
    });
    const chunks = chunkWhatsAppText(formatted);
    const messageIds = await this.deliverChunks(
      account,
      toWhatsAppJid(row.ownerPhone),
      chunks,
      input,
    );
    this.store.upsertConnection(
      account,
      { lastMessageAt: this.now(), lastError: null },
      this.now(),
    );
    return {
      status: 'sent',
      to: row.ownerPhone,
      from: row.botPhone ?? null,
      chunks: chunks.length,
      messageIds,
    };
  }

  private async sendMediaSerialized(
    account: string,
    input: WhatsAppSendMediaInput,
  ): Promise<WhatsAppSendMediaResult> {
    const row = this.requireOwner(account);
    const plan = buildOutboundMediaPlan(input);
    const session = await this.ensureLiveSession(account, row.status);
    if (!session.sendMedia) {
      throw new WhatsAppError('This WhatsApp transport does not support sending files.', {
        status: 501,
        code: 'unsupported',
      });
    }
    this.checkRateLimit(account, input.priority ?? 'tool');
    const jid = toWhatsAppJid(row.ownerPhone);
    const waId = await this.deliverWithReconnect(account, (live) => {
      if (!live.sendMedia) {
        throw new WhatsAppError('This WhatsApp transport does not support sending files.', {
          status: 501,
          code: 'unsupported',
        });
      }
      return live.sendMedia(jid, plan.payload);
    });
    const messageIds: string[] = [];
    if (waId) messageIds.push(waId);
    this.recordOutbound(account, waId, input);
    if (plan.followUpText) {
      const extraIds = await this.deliverChunks(
        account,
        jid,
        chunkWhatsAppText(plan.followUpText),
        input,
      );
      messageIds.push(...extraIds);
    }
    this.store.upsertConnection(
      account,
      { lastMessageAt: this.now(), lastError: null },
      this.now(),
    );
    return {
      status: 'sent',
      to: row.ownerPhone,
      from: row.botPhone ?? null,
      mediaKind: plan.payload.kind,
      fileName: plan.payload.fileName,
      mime: plan.payload.mime,
      bytes: plan.payload.bytes.length,
      messageIds,
    };
  }

  private recordOutbound(
    account: string,
    waId: string | null,
    input: {
      botId?: string | null;
      chatId?: string | null;
      runId?: string | null;
      priority?: WhatsAppSendPriority;
    },
  ): void {
    this.store.recordMessage({
      account,
      botId: input.botId ?? null,
      chatId: input.chatId ?? null,
      waMessageId: waId,
      runId: input.runId ?? (input.priority === 'ack' ? 'wa-ack' : null),
      direction: 'outbound',
      createdAt: this.now(),
    });
  }

  private async deliverChunks(
    account: string,
    jid: string,
    chunks: string[],
    input: {
      botId?: string | null;
      chatId?: string | null;
      runId?: string | null;
      priority?: WhatsAppSendPriority;
    },
  ): Promise<string[]> {
    const messageIds: string[] = [];
    for (let index = 0; index < chunks.length; index++) {
      if (index > 0 && this.chunkDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.chunkDelayMs));
      }
      const waId = await this.deliverWithReconnect(account, (live) =>
        live.sendText(jid, chunks[index]!),
      );
      if (waId) messageIds.push(waId);
      this.recordOutbound(account, waId, input);
    }
    return messageIds;
  }

  private async deliverWithReconnect(
    account: string,
    action: (session: WhatsAppTransportSession) => Promise<string | null>,
  ): Promise<string | null> {
    const session = await this.ensureLiveSession(account, 'disconnected');
    try {
      return await action(session);
    } catch (error) {
      const current = this.sessions.accounts.get(account);
      if (current && (current.status === 'connecting' || current.status === 'reconnecting')) {
        await this.sessions.waitForOpen(current, this.reconnectWaitMs);
        const recovered = this.sessions.accounts.get(account);
        if (recovered?.session && recovered.status === 'connected') {
          return await action(recovered.session);
        }
      }
      throw error;
    }
  }

  private checkRateLimit(account: string, priority: WhatsAppSendPriority): void {
    if (priority === 'ack') return;
    const now = this.now();
    const bucket = priority === 'reply' ? this.replySendLog : this.toolSendLog;
    const limit = priority === 'reply' ? RATE_MAX_REPLY_SENDS : RATE_MAX_TOOL_SENDS;
    const recent = (bucket.get(account) ?? []).filter((ts) => now - ts < RATE_WINDOW_MS);
    if (recent.length >= limit) {
      throw new WhatsAppError(
        `WhatsApp rate limit reached (${limit} messages per minute). Wait a moment before sending another message.`,
        { status: 429, code: 'rate_limited' },
      );
    }
    recent.push(now);
    bucket.set(account, recent);
  }
}
