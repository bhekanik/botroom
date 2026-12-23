import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  makeCacheableSignalKeyStore,
  normalizeMessageContent,
} from 'baileys';
import type { AuthenticationState, proto, WAMessage, WAVersion } from 'baileys';
import { jidToPhone } from './phone.ts';
import type {
  WhatsAppDisconnectKind,
  WhatsAppInboundMedia,
  WhatsAppInboundMessage,
  WhatsAppTransport,
  WhatsAppTransportConnectOptions,
  WhatsAppTransportSession,
} from './types.ts';

type MinimalLogger = {
  level: string;
  child: () => MinimalLogger;
  trace: (...args: unknown[]) => void;
  debug: (...args: unknown[]) => void;
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
  fatal: (...args: unknown[]) => void;
};

const MAX_FORWARDED_LOGS = 40;
const CODE_PAIRING_QR_TIMEOUT_MS = 60_000;
const OUTBOUND_CACHE_MAX = 200;
const OUTBOUND_CACHE_TTL_MS = 30 * 60_000;

function logText(item: unknown): string {
  if (typeof item === 'string') return item;
  if (item instanceof Error) return item.message;
  if (!item || typeof item !== 'object') return '';
  const err =
    (item as { err?: unknown; error?: unknown }).err ?? (item as { error?: unknown }).error;
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(item);
  } catch {
    return '';
  }
}

function createSilentLogger(
  onDecryptError: () => void,
  onLog?: (text: string) => void,
): MinimalLogger {
  let forwarded = 0;
  const inspect = (level: string, args: unknown[]) => {
    const texts = args.map(logText).filter(Boolean);
    if (texts.some((text) => /Bad MAC|No session record/i.test(text))) {
      onDecryptError();
      return;
    }
    if (!onLog || forwarded >= MAX_FORWARDED_LOGS || !texts.length) return;
    forwarded += 1;
    onLog(`baileys ${level}: ${texts.join(' ').slice(0, 500)}`);
  };
  const logger: MinimalLogger = {
    level: 'silent',
    child: () => logger,
    trace: () => {},
    debug: () => {},
    info: () => {},
    warn: (...args) => inspect('warn', args),
    error: (...args) => inspect('error', args),
    fatal: (...args) => inspect('fatal', args),
  };
  return logger;
}

function parsePinnedVersion(raw: string | undefined): WAVersion | null {
  if (!raw?.trim()) return null;
  const parts = raw
    .trim()
    .split(/[.,]/)
    .map((part) => Number(part.trim()));
  if (parts.length !== 3 || parts.some((n) => !Number.isInteger(n) || n < 0)) return null;
  return [parts[0]!, parts[1]!, parts[2]!];
}

async function resolveWhatsAppVersion(): Promise<WAVersion | undefined> {
  const pinned = parsePinnedVersion(process.env.BOTROOM_WHATSAPP_WEB_VERSION);
  if (pinned) return pinned;
  try {
    const live = await fetchLatestWaWebVersion({ signal: AbortSignal.timeout(10_000) });
    if (live?.version?.length === 3 && !live.error) return live.version;
  } catch {}
  try {
    const fallback = await fetchLatestBaileysVersion();
    if (fallback?.version?.length === 3 && !fallback.error) return fallback.version;
  } catch {}
  return undefined;
}

function classifyDisconnect(statusCode: number | null): WhatsAppDisconnectKind {
  if (statusCode === DisconnectReason.loggedOut || statusCode === 401) return 'logged_out';
  if (statusCode === DisconnectReason.restartRequired || statusCode === 515)
    return 'restart_required';
  if (statusCode === 405) return 'version_outdated';
  if (statusCode === DisconnectReason.connectionReplaced || statusCode === 440)
    return 'connection_replaced';
  return 'transient';
}

function disconnectStatusCode(error: unknown): number | null {
  if (!error || typeof error !== 'object') return null;
  const output = (error as { output?: { statusCode?: unknown } }).output;
  if (typeof output?.statusCode === 'number') return output.statusCode;
  const code = (error as { statusCode?: unknown }).statusCode;
  return typeof code === 'number' ? code : null;
}

function disconnectReason(error: unknown, statusCode: number | null): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  if (statusCode !== null) return `WhatsApp connection closed (${statusCode}).`;
  return 'WhatsApp connection closed.';
}

function extractTextFromContent(content: proto.IMessage | null | undefined): string {
  if (!content) return '';
  const normalized = normalizeMessageContent(content);
  if (!normalized) return '';
  return (
    normalized.conversation ||
    normalized.extendedTextMessage?.text ||
    normalized.imageMessage?.caption ||
    normalized.videoMessage?.caption ||
    normalized.documentMessage?.caption ||
    ''
  ).trim();
}

function extractContextInfo(
  content: proto.IMessage | null | undefined,
): proto.IContextInfo | null | undefined {
  if (!content) return null;
  return (
    content.extendedTextMessage?.contextInfo ??
    content.imageMessage?.contextInfo ??
    content.videoMessage?.contextInfo ??
    content.documentMessage?.contextInfo ??
    content.audioMessage?.contextInfo ??
    content.stickerMessage?.contextInfo ??
    null
  );
}

function extractMedia(
  msg: WAMessage,
  content: proto.IMessage,
  reuploadRequest: (msg: WAMessage) => Promise<WAMessage>,
  logger: MinimalLogger,
): WhatsAppInboundMedia | null {
  const download = async (): Promise<Buffer> => {
    const out = await downloadMediaMessage(
      msg,
      'buffer',
      {},
      { reuploadRequest, logger: logger as never },
    );
    return Buffer.isBuffer(out) ? out : Buffer.from(out as Uint8Array);
  };
  if (content.audioMessage) {
    return {
      kind: 'audio',
      mime: content.audioMessage.mimetype ?? 'audio/ogg',
      fileName: 'voice-note.ogg',
      caption: '',
      download,
    };
  }
  if (content.imageMessage) {
    const mime = content.imageMessage.mimetype ?? 'image/jpeg';
    const ext = mime.includes('png') ? 'png' : 'jpg';
    return {
      kind: 'image',
      mime,
      fileName: `whatsapp-photo.${ext}`,
      caption: (content.imageMessage.caption ?? '').trim(),
      download,
    };
  }
  if (content.documentMessage) {
    return {
      kind: 'document',
      mime: content.documentMessage.mimetype ?? 'application/octet-stream',
      fileName: content.documentMessage.fileName?.trim() || 'whatsapp-document',
      caption: (content.documentMessage.caption ?? '').trim(),
      download,
    };
  }
  if (
    content.videoMessage ||
    content.locationMessage ||
    content.liveLocationMessage ||
    content.contactMessage ||
    content.contactsArrayMessage ||
    content.stickerMessage
  ) {
    return {
      kind: 'unsupported',
      mime: content.videoMessage?.mimetype ?? null,
      fileName: null,
      caption: (content.videoMessage?.caption ?? '').trim(),
    };
  }
  return null;
}

function messageTimestampMs(raw: WAMessage['messageTimestamp']): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw * 1000;
  if (typeof raw === 'string' && /^\d+$/.test(raw)) return Number(raw) * 1000;
  if (raw && typeof raw === 'object' && 'toNumber' in raw && typeof raw.toNumber === 'function') {
    const num = raw.toNumber();
    return Number.isFinite(num) ? num * 1000 : null;
  }
  return null;
}

type LidMappingReader = {
  getPNForLID?: (lid: string) => Promise<string | null | undefined>;
  getLIDForPN?: (pn: string) => Promise<string | null | undefined>;
};

async function resolveSenderPhone(
  msg: WAMessage,
  auth: AuthenticationState,
  lidMapping?: LidMappingReader,
): Promise<string | null> {
  const direct = jidToPhone(msg.key.remoteJid) ?? jidToPhone(msg.key.remoteJidAlt);
  if (direct) return direct;
  const remote = msg.key.remoteJid;
  if (typeof remote === 'string' && (remote.endsWith('@lid') || remote.endsWith('@hosted.lid'))) {
    try {
      const pnJid = await lidMapping?.getPNForLID?.(remote);
      const fromRepo = jidToPhone(pnJid);
      if (fromRepo) return fromRepo;
    } catch {}
    const lidUser = remote.split('@')[0]?.split(':')[0] ?? '';
    if (lidUser) {
      try {
        const mapped = await auth.keys.get('lid-mapping', [`${lidUser}_reverse`, lidUser]);
        const value = mapped[`${lidUser}_reverse`] ?? mapped[lidUser];
        if (typeof value === 'string') {
          const digits = value.replace(/\D/g, '');
          if (/^[1-9]\d{6,14}$/.test(digits)) return `+${digits}`;
        }
      } catch {}
    }
  }
  return null;
}

function isLinkedCreds(creds: AuthenticationState['creds']): boolean {
  return Boolean(creds.registered || creds.me?.id);
}

export function createBaileysTransport(): WhatsAppTransport {
  return {
    async connect(options: WhatsAppTransportConnectOptions): Promise<WhatsAppTransportSession> {
      const { auth, saveCreds, pairingPhoneDigits, handlers } = options;
      const version = await resolveWhatsAppVersion();
      const log = (text: string) => handlers.onLog?.(text);
      const logger = createSilentLogger(() => handlers.onDecryptError(), handlers.onLog);
      const outboundCache = new Map<string, { message: proto.IMessage; at: number }>();
      const rememberOutbound = (
        id: string | null | undefined,
        message: proto.IMessage | null | undefined,
      ) => {
        if (!id || !message) return;
        const now = Date.now();
        outboundCache.set(id, { message, at: now });
        if (outboundCache.size > OUTBOUND_CACHE_MAX) {
          for (const [key, entry] of outboundCache) {
            if (now - entry.at > OUTBOUND_CACHE_TTL_MS || outboundCache.size > OUTBOUND_CACHE_MAX) {
              outboundCache.delete(key);
            }
          }
        }
      };

      log(
        `connecting with WhatsApp Web ${version ? version.join('.') : 'default'} version, ${
          pairingPhoneDigits
            ? 'pairing by code'
            : isLinkedCreds(auth.creds)
              ? 'linked session'
              : 'pairing by QR'
        }`,
      );
      const sock = makeWASocket({
        auth: {
          creds: auth.creds,
          keys: makeCacheableSignalKeyStore(auth.keys, logger as never),
        },
        ...(version ? { version } : {}),
        ...(pairingPhoneDigits ? { qrTimeout: CODE_PAIRING_QR_TIMEOUT_MS } : {}),
        getMessage: async (key) => {
          if (!key.id) return undefined;
          const hit = outboundCache.get(key.id);
          if (!hit) return undefined;
          if (Date.now() - hit.at > OUTBOUND_CACHE_TTL_MS) {
            outboundCache.delete(key.id);
            return undefined;
          }
          return hit.message;
        },
        logger: logger as never,
        browser: Browsers.macOS('Botroom'),
        syncFullHistory: false,
        markOnlineOnConnect: false,
        connectTimeoutMs: 30_000,
        defaultQueryTimeoutMs: 30_000,
      });

      let closedLocally = false;
      let pairingRequested = false;
      let availableSent = false;
      const subscribed = new Set<string>();
      const lidMapping = (
        sock as unknown as { signalRepository?: { lidMapping?: LidMappingReader } }
      ).signalRepository?.lidMapping;

      const toInbound = async (msg: WAMessage): Promise<WhatsAppInboundMessage | null> => {
        const remoteJid = msg.key.remoteJid;
        const waMessageId = msg.key.id;
        if (!remoteJid || !waMessageId || msg.key.fromMe) return null;
        if (
          remoteJid.endsWith('@g.us') ||
          remoteJid.endsWith('@newsletter') ||
          remoteJid === 'status@broadcast'
        ) {
          return null;
        }
        const content = normalizeMessageContent(msg.message);
        if (!content) return null;
        const text = extractTextFromContent(content);
        const media = extractMedia(msg, content, sock.updateMediaMessage, logger);
        if (!text && !media) return null;
        const contextInfo = extractContextInfo(content);
        const quotedMessageId = contextInfo?.stanzaId ?? null;
        const quotedText = extractTextFromContent(contextInfo?.quotedMessage) || null;
        const senderPhone = await resolveSenderPhone(msg, auth, lidMapping);
        return {
          waMessageId,
          senderJid: remoteJid,
          senderPhone,
          text,
          quotedMessageId,
          quotedText,
          media,
          timestampMs: messageTimestampMs(msg.messageTimestamp),
        };
      };

      sock.ev.on('creds.update', () => {
        void saveCreds().catch((error: unknown) => {
          log(`failed to save WhatsApp credentials: ${logText(error) || 'unknown error'}`);
        });
      });

      sock.ev.on('messages.upsert', ({ messages, type }) => {
        if (closedLocally || (type !== 'notify' && type !== 'append') || !handlers.onInboundMessage)
          return;
        for (const msg of messages) {
          void toInbound(msg)
            .then((inbound) => {
              if (!closedLocally && inbound) handlers.onInboundMessage?.(inbound);
            })
            .catch(() => {});
        }
      });

      sock.ev.on('connection.update', (update) => {
        if (closedLocally) return;
        if (update.qr) {
          if (pairingPhoneDigits && !pairingRequested && !isLinkedCreds(auth.creds)) {
            pairingRequested = true;
            void sock
              .requestPairingCode(pairingPhoneDigits)
              .then((code) => {
                log(
                  code
                    ? 'pairing code accepted by WhatsApp'
                    : 'pairing code request returned no code',
                );
                if (!closedLocally && code) handlers.onPairingCode(code);
              })
              .catch((error: unknown) => {
                log(`pairing code request refused: ${logText(error) || 'unknown error'}`);
                if (!closedLocally && update.qr) handlers.onQr(update.qr);
              });
          } else if (!pairingPhoneDigits) {
            handlers.onQr(update.qr);
          }
        }
        if (update.isNewLogin) log('WhatsApp accepted the link; restarting to log in');
        if (update.connection && update.connection !== 'close')
          log(`connection ${update.connection}`);
        if (update.connection === 'open') {
          const botJid = sock.user?.id ?? auth.creds.me?.id ?? null;
          handlers.onOpen({ botJid, botPhone: jidToPhone(botJid) });
        }
        if (update.connection === 'close') {
          availableSent = false;
          const err = update.lastDisconnect?.error;
          const statusCode = disconnectStatusCode(err);
          log(
            `connection closed (${statusCode ?? 'no status'}): ${disconnectReason(err, statusCode)}; linked=${isLinkedCreds(auth.creds)}`,
          );
          handlers.onClose({
            kind: classifyDisconnect(statusCode),
            statusCode,
            reason: disconnectReason(err, statusCode),
          });
        }
      });

      return {
        async sendText(jid: string, text: string): Promise<string | null> {
          const sent = await sock.sendMessage(jid, { text });
          rememberOutbound(sent?.key?.id, sent?.message);
          return sent?.key?.id ?? null;
        },
        async sendPresence(jid: string, state: 'composing' | 'paused'): Promise<void> {
          try {
            if (state === 'composing') {
              if (!availableSent) {
                await sock.sendPresenceUpdate('available');
                availableSent = true;
              }
              if (!subscribed.has(jid)) {
                subscribed.add(jid);
                await sock.presenceSubscribe(jid);
              }
              await sock.sendPresenceUpdate('composing', jid);
            } else {
              await sock.sendPresenceUpdate('paused', jid);
              await sock.sendPresenceUpdate('unavailable');
              availableSent = false;
            }
          } catch (error) {
            log(`presence ${state} failed: ${logText(error) || 'unknown error'}`);
          }
        },
        async sendReaction(jid: string, waMessageId: string, emoji: string): Promise<void> {
          try {
            await sock.sendMessage(jid, {
              react: { text: emoji, key: { remoteJid: jid, id: waMessageId, fromMe: false } },
            });
          } catch (error) {
            log(`reaction failed: ${logText(error) || 'unknown error'}`);
          }
        },
        async markRead(jid: string, waMessageId: string): Promise<void> {
          try {
            await sock.readMessages([{ remoteJid: jid, id: waMessageId, fromMe: false }]);
          } catch (error) {
            log(`read receipt failed: ${logText(error) || 'unknown error'}`);
          }
        },
        async warmLid(jid: string): Promise<void> {
          try {
            await lidMapping?.getLIDForPN?.(jid);
          } catch {}
        },
        async logout(): Promise<void> {
          closedLocally = true;
          if (isLinkedCreds(auth.creds)) {
            try {
              await Promise.race([
                sock.logout(),
                new Promise<void>((resolve) => setTimeout(resolve, 4_000).unref()),
              ]);
            } catch {}
          }
          try {
            await sock.end(undefined);
          } catch {}
        },
        async close(): Promise<void> {
          closedLocally = true;
          try {
            await sock.end(undefined);
          } catch {}
        },
      };
    },
  };
}
