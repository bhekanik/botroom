import { buildOutboundMediaPlan } from './media-mime.ts';
import { chunkWhatsAppText, formatWhatsAppMessage, toWhatsAppJid } from './phone.ts';
import { BOT_POLL, partMark } from './run-marks.ts';
import type { WhatsAppSessionManager } from './session-manager.ts';
import type { WhatsAppStore } from './store.ts';
import { WhatsAppError } from './types.ts';
import type {
  WhatsAppCard,
  WhatsAppConnectionStatus,
  WhatsAppPoll,
  WhatsAppPollInput,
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
const MAX_LABELS = 200;
const NAME_REPEAT_MS = 6 * 60 * 60_000;

type SendTarget = Pick<
  WhatsAppSendInput,
  'botId' | 'botName' | 'chatId' | 'runId' | 'priority' | 'quote'
>;

function sendFailure(error: unknown): WhatsAppError {
  if (error instanceof WhatsAppError) return error;
  const detail = error instanceof Error ? error.message : String(error);
  return new WhatsAppError(`WhatsApp did not accept the message: ${detail}`, {
    status: 503,
    code: 'send_failed',
  });
}

export class WhatsAppDelivery {
  private readonly store: WhatsAppStore;
  private readonly sessions: WhatsAppSessionManager;
  private readonly chunkDelayMs: number;
  private readonly reconnectWaitMs: number;
  private readonly now: () => number;
  private readonly toolSendLog = new Map<string, number[]>();
  private readonly replySendLog = new Map<string, number[]>();
  private readonly labels = new Map<string, string>();
  private readonly unnamed = new Map<string, string>();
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

  sendPoll(
    account: string,
    poll: WhatsAppPollInput,
  ): Promise<{ id: string; message: string } | null> {
    return this.enqueue(account, async () => {
      const row = this.requireOwner(account);
      const session = await this.ensureLiveSession(account, row.status);
      if (!session.sendPoll) return null;
      this.checkRateLimit(account, poll.priority ?? 'reply');
      const label = this.nameFor(account, poll);
      const sent = await this.deliverWithReconnect(
        account,
        async (live) =>
          (await live.sendPoll?.(toWhatsAppJid(row.ownerPhone), {
            question: label ? `[${label}] ${poll.question}` : poll.question,
            options: poll.options,
          })) ?? null,
      );
      if (sent) this.recordOutbound(account, sent.id, poll);
      return sent;
    });
  }

  private async sendBotPoll(
    account: string,
    poll: WhatsAppPoll,
    input: SendTarget,
  ): Promise<{ status: 'sent'; to: string; messageIds: string[] }> {
    const sent = await this.sendPoll(account, { priority: 'tool', ...poll, ...input });
    if (!sent)
      throw new WhatsAppError('This WhatsApp connection cannot send a poll. Ask in text.', {
        status: 501,
        code: 'unsupported',
      });
    this.store.recordAsk(
      account,
      {
        waMessageId: sent.id,
        askKey: `${BOT_POLL}${sent.id}`,
        chatId: input.chatId ?? '',
        body: poll.question,
        poll: sent.message,
      },
      this.now(),
    );
    return { status: 'sent', to: this.requireOwner(account).ownerPhone, messageIds: [sent.id] };
  }

  sendCard(
    account: string,
    card: WhatsAppCard,
    input: SendTarget,
  ): Promise<{ status: 'sent'; to: string; messageIds: string[] }> {
    if ('poll' in card) return this.sendBotPoll(account, card.poll, input);
    return this.enqueue(account, async () => {
      const row = this.requireOwner(account);
      await this.ensureLiveSession(account, row.status);
      this.checkRateLimit(account, input.priority ?? 'tool');
      const jid = toWhatsAppJid(row.ownerPhone);
      const name = this.nameFor(account, input);
      const id = await this.deliverWithReconnect(account, async (live) => {
        const sending =
          'place' in card
            ? live.sendLocation?.(jid, card.place)
            : live.sendContact?.(jid, card.contact);
        if (!sending)
          throw new WhatsAppError('This WhatsApp transport cannot send that card.', {
            status: 501,
            code: 'unsupported',
          });
        return sending;
      });
      this.recordOutbound(account, id, input, Boolean(name));
      return { status: 'sent', to: row.ownerPhone, messageIds: id ? [id] : [] };
    });
  }

  editText(account: string, waMessageId: string, message: string): Promise<void> {
    return this.enqueue(account, async () => {
      const row = this.requireOwner(account);
      const live = this.sessions.accounts.get(account);
      if (!live?.session?.editText || live.status !== 'connected') return;
      await live.session.editText(
        toWhatsAppJid(row.ownerPhone),
        waMessageId,
        formatWhatsAppMessage(message, {
          botName: this.labels.get(waMessageId),
          includeLink: false,
        }),
      );
    });
  }

  private rememberLabel(waMessageId: string | null, text: string, botName?: string | null): void {
    if (!waMessageId || !botName || !text.startsWith(`[${botName}]`)) return;
    this.labels.set(waMessageId, botName);
    const oldest = this.labels.size > MAX_LABELS ? this.labels.keys().next().value : undefined;
    if (oldest) this.labels.delete(oldest);
  }

  private nameFor(
    account: string,
    input: { botId?: string | null; botName?: string | null },
  ): string | null {
    if (!input.botName || !input.botId) return input.botName ?? null;
    if (this.unnamed.get(account) === input.botId) return input.botName;
    const last = this.store.latestOutboundBot(account);
    return last?.botId === input.botId && this.now() - last.createdAt < NAME_REPEAT_MS
      ? null
      : input.botName;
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
      throw new WhatsAppError('Message text is required.', {
        status: 400,
        code: 'invalid_input',
      });
    }
    await this.ensureLiveSession(account, row.status);
    this.checkRateLimit(account, input.priority ?? 'tool');
    const formatted = this.formatFor(account, text, input);
    const { chunks, messageIds } = await this.deliverChunks(
      account,
      toWhatsAppJid(row.ownerPhone),
      formatted,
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
      chunks,
      messageIds,
    };
  }

  private async sendMediaSerialized(
    account: string,
    input: WhatsAppSendMediaInput,
  ): Promise<WhatsAppSendMediaResult> {
    const row = this.requireOwner(account);
    const botName = this.nameFor(account, input);
    const plan = buildOutboundMediaPlan({ ...input, botName });
    const nameless = Boolean(botName) && plan.payload.kind === 'audio' && !input.introduced;
    const session = await this.ensureLiveSession(account, row.status);
    if (!session.sendMedia) {
      throw new WhatsAppError('This WhatsApp transport does not support sending files.', {
        status: 501,
        code: 'unsupported',
      });
    }
    this.checkRateLimit(account, input.priority ?? 'tool');
    const jid = toWhatsAppJid(row.ownerPhone);
    const messageIds: string[] = [];
    const mark = input.runId && plan.followUpText ? partMark(input.runId, 'media', 0) : input.runId;
    const onlyWordsLeft =
      input.runId &&
      mark !== input.runId &&
      this.store.hasOutboundForRun(account, mark!) &&
      !this.store.hasOutboundForRun(account, input.runId);
    if (!onlyWordsLeft) {
      const waId = await this.deliverWithReconnect(account, (live) => {
        if (!live.sendMedia) {
          throw new WhatsAppError('This WhatsApp transport does not support sending files.', {
            status: 501,
            code: 'unsupported',
          });
        }
        return live.sendMedia(jid, plan.payload, input.quote);
      });
      if (waId) messageIds.push(waId);
      this.recordOutbound(account, waId, { ...input, runId: mark }, nameless);
    }
    if (plan.followUpText) {
      const extra = await this.deliverChunks(account, jid, plan.followUpText, {
        ...input,
        quote: null,
      });
      messageIds.push(...extra.messageIds);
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

  private formatFor(account: string, text: string, input: WhatsAppSendInput): string {
    const format = (botName: string | null) =>
      formatWhatsAppMessage(text, {
        botName,
        chatUrl: input.chatUrl,
        includeLink: input.includeLink,
      });
    const { runId } = input;
    const started = runId
      ? [format(input.botName ?? null), format(null)].find((message) =>
          this.store.hasOutboundForRun(account, partMark(runId, message, 0)),
        )
      : undefined;
    return started ?? format(this.nameFor(account, input));
  }

  private recordOutbound(
    account: string,
    waId: string | null,
    input: SendTarget,
    nameless = false,
  ): void {
    if (input.botId && nameless) this.unnamed.set(account, input.botId);
    else if (input.botId) this.unnamed.delete(account);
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
    text: string,
    input: SendTarget,
  ): Promise<{ chunks: number; messageIds: string[] }> {
    const chunks = chunkWhatsAppText(text);
    const messageIds: string[] = [];
    const isDone = Boolean(input.runId && this.store.hasOutboundForRun(account, input.runId));
    for (let index = 0; index < chunks.length; index++) {
      const last = index === chunks.length - 1;
      const mark = input.runId && !last ? partMark(input.runId, text, index) : input.runId;
      if (mark && !last && !isDone && this.store.hasOutboundForRun(account, mark)) continue;
      if (index > 0 && this.chunkDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.chunkDelayMs));
      }
      const waId = await this.deliverWithReconnect(account, (live) =>
        live.sendText(jid, chunks[index]!, index === 0 ? input.quote : null),
      );
      if (waId) messageIds.push(waId);
      this.recordOutbound(account, waId, { ...input, runId: mark });
      this.rememberLabel(waId, chunks[index]!, input.botName);
    }
    return { chunks: chunks.length, messageIds };
  }

  private async deliverWithReconnect<T>(
    account: string,
    action: (session: WhatsAppTransportSession) => Promise<T>,
  ): Promise<T> {
    const session = await this.ensureLiveSession(account, 'disconnected');
    try {
      return await action(session);
    } catch (error) {
      const current = this.sessions.accounts.get(account);
      if (current && (current.status === 'connecting' || current.status === 'reconnecting')) {
        await this.sessions.waitForOpen(current, this.reconnectWaitMs);
        const recovered = this.sessions.accounts.get(account);
        if (recovered?.session && recovered.status === 'connected') {
          return await action(recovered.session).catch((again) => {
            throw sendFailure(again);
          });
        }
      }
      throw sendFailure(error);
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
