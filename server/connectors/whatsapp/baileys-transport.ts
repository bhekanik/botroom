import makeWASocket, {
  Browsers,
  getAggregateVotesInPollMessage,
  makeCacheableSignalKeyStore,
  normalizeMessageContent,
  proto,
  WAMessageStubType,
} from 'baileys';
import type { WAMessage, WAMessageKey } from 'baileys';
import {
  classifyDisconnect,
  createSilentLogger,
  disconnectReason,
  disconnectStatusCode,
  isLinkedCreds,
  logText,
  resolveSenderPhone,
  resolveWhatsAppVersion,
} from './baileys-connection.ts';
import type { LidMappingReader } from './baileys-connection.ts';
import {
  extractContextInfo,
  extractMedia,
  extractTextFromContent,
  messageTimestampMs,
} from './baileys-message.ts';
import { isOggOpus } from './media-mime.ts';
import { jidToPhone } from './phone.ts';
import type {
  WhatsAppInboundActionKind,
  WhatsAppInboundMessage,
  WhatsAppOutboundMediaPayload,
  WhatsAppQuote,
  WhatsAppTransport,
  WhatsAppTransportConnectOptions,
  WhatsAppTransportSession,
} from './types.ts';

const CODE_PAIRING_QR_TIMEOUT_MS = 60_000;
const OUTBOUND_CACHE_MAX = 200;
const OUTBOUND_CACHE_TTL_MS = 30 * 60_000;

export function createBaileysTransport(): WhatsAppTransport {
  return {
    async connect(options: WhatsAppTransportConnectOptions): Promise<WhatsAppTransportSession> {
      const { auth, saveCreds, pairingPhoneDigits, loadMessage, handlers } = options;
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

      const storedMessage = (id: string): proto.IMessage | undefined => {
        const saved = loadMessage?.(id);
        return saved ? proto.Message.decode(Buffer.from(saved, 'base64')) : undefined;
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
          if (hit && Date.now() - hit.at <= OUTBOUND_CACHE_TTL_MS) return hit.message;
          outboundCache.delete(key.id);
          return storedMessage(key.id);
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
        sock as unknown as {
          signalRepository?: { lidMapping?: LidMappingReader };
        }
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
        const quotedContent = normalizeMessageContent(contextInfo?.quotedMessage);
        const quotedMedia =
          quotedContent && quotedMessageId
            ? extractMedia(
                {
                  key: { remoteJid, id: quotedMessageId },
                  message: contextInfo!.quotedMessage,
                },
                quotedContent,
                sock.updateMediaMessage,
                logger,
              )
            : null;
        const senderPhone = await resolveSenderPhone(msg, auth, lidMapping);
        return {
          waMessageId,
          senderJid: remoteJid,
          senderPhone,
          text,
          quotedMessageId,
          quotedText,
          quotedMedia,
          forwarded: Boolean(contextInfo?.isForwarded),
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

      const forwardAction = (
        key: WAMessageKey | null | undefined,
        timestampMs: number | null,
        action: WhatsAppInboundActionKind,
      ) => {
        const senderJid = key?.remoteJid;
        if (closedLocally || !senderJid || key.fromMe || senderJid.endsWith('@g.us')) return;
        void resolveSenderPhone({ key }, auth, lidMapping)
          .then((senderPhone) => {
            if (!closedLocally)
              handlers.onInboundAction?.({
                ...action,
                senderJid,
                senderPhone,
                timestampMs,
              });
          })
          .catch(() => {});
      };

      sock.ev.on('messages.reaction', (reactions) => {
        for (const { key, reaction } of reactions) {
          if (!key.id) continue;
          const sentAt = Number(reaction.senderTimestampMs ?? 0);
          forwardAction(reaction.key, sentAt || null, {
            kind: 'reaction',
            targetId: key.id,
            emoji: reaction.text ?? '',
          });
        }
      });

      sock.ev.on('messages.update', (updates) => {
        for (const { key, update } of updates) {
          if (!key.id) continue;
          for (const pollUpdate of update.pollUpdates ?? []) {
            const message = outboundCache.get(key.id)?.message ?? storedMessage(key.id);
            if (!message) continue;
            const options = getAggregateVotesInPollMessage({
              message,
              pollUpdates: [pollUpdate],
            })
              .filter((option) => option.voters.length > 0)
              .map((option) => option.name);
            const sentAt = Number(pollUpdate.senderTimestampMs ?? 0);
            forwardAction(pollUpdate.pollUpdateMessageKey, sentAt || null, {
              kind: 'vote',
              targetId: key.id,
              options,
            });
          }
          if (update.messageStubType === WAMessageStubType.REVOKE) {
            forwardAction(key, null, { kind: 'delete', targetId: key.id });
          } else if (update.message?.editedMessage) {
            const text = extractTextFromContent(update.message);
            if (text)
              forwardAction(key, messageTimestampMs(update.messageTimestamp), {
                kind: 'edit',
                targetId: key.id,
                text,
              });
          }
        }
      });

      sock.ev.on('call', (calls) => {
        for (const call of calls) {
          if (call.status !== 'offer' || call.isGroup) continue;
          const key = { remoteJid: call.from, remoteJidAlt: call.callerPn };
          forwardAction(key, call.date.getTime(), {
            kind: 'call',
            callId: call.id,
          });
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

      const quoting = (jid: string, quote: WhatsAppQuote | null | undefined) =>
        quote
          ? {
              quoted: {
                key: { remoteJid: jid, id: quote.waMessageId, fromMe: false },
                message: { conversation: quote.text || '…' },
              },
            }
          : undefined;
      const send = async (
        jid: string,
        content: Parameters<typeof sock.sendMessage>[1],
        quote?: WhatsAppQuote | null,
      ): Promise<WAMessage | undefined> => {
        const sent = await sock.sendMessage(jid, content, quoting(jid, quote));
        rememberOutbound(sent?.key?.id, sent?.message);
        return sent;
      };

      return {
        async sendText(jid, text, quote): Promise<string | null> {
          return (await send(jid, { text }, quote))?.key?.id ?? null;
        },
        async declineCall(callId, from): Promise<void> {
          try {
            await sock.rejectCall(callId, from);
          } catch (error) {
            log(`declining a call failed: ${logText(error) || 'unknown error'}`);
          }
        },
        async sendPoll(jid, { question, options: values }) {
          const sent = await send(jid, {
            poll: { name: question, values, selectableCount: 1 },
          });
          if (!sent?.key?.id || !sent.message) return null;
          const message = Buffer.from(proto.Message.encode(sent.message).finish());
          return { id: sent.key.id, message: message.toString('base64') };
        },
        async sendLocation(jid, { latitude, longitude, name, address }): Promise<string | null> {
          const sent = await send(jid, {
            location: {
              degreesLatitude: latitude,
              degreesLongitude: longitude,
              name,
              address,
            },
          });
          return sent?.key?.id ?? null;
        },
        async sendContact(jid, { name, phone, organization }): Promise<string | null> {
          const clean = (value: string) =>
            value.replace(/[\r\n]+/g, ' ').replace(/([,;\\])/g, '\\$1');
          const vcard = [
            'BEGIN:VCARD',
            'VERSION:3.0',
            `FN:${clean(name)}`,
            ...(organization ? [`ORG:${clean(organization)}`] : []),
            `TEL;type=CELL;type=VOICE;waid=${phone.replace(/\D/g, '')}:${phone}`,
            'END:VCARD',
          ].join('\n');
          const sent = await send(jid, {
            contacts: { displayName: name, contacts: [{ vcard }] },
          });
          return sent?.key?.id ?? null;
        },
        async editText(jid, waMessageId, text): Promise<void> {
          await sock.sendMessage(jid, {
            text,
            edit: { remoteJid: jid, id: waMessageId, fromMe: true },
          });
        },
        async sendMedia(
          jid: string,
          media: WhatsAppOutboundMediaPayload,
          quote?: WhatsAppQuote | null,
        ): Promise<string | null> {
          const content =
            media.kind === 'image'
              ? {
                  image: media.bytes,
                  mimetype: media.mime,
                  ...(media.caption ? { caption: media.caption } : {}),
                }
              : media.kind === 'video'
                ? {
                    video: media.bytes,
                    mimetype: media.mime,
                    ...(media.caption ? { caption: media.caption } : {}),
                  }
                : media.kind === 'audio'
                  ? (() => {
                      const opusVoiceNote = media.mime.includes('ogg') && isOggOpus(media.bytes);
                      return {
                        audio: media.bytes,
                        mimetype: opusVoiceNote ? 'audio/ogg; codecs=opus' : media.mime,
                        ptt: opusVoiceNote,
                      };
                    })()
                  : {
                      document: media.bytes,
                      mimetype: media.mime,
                      fileName: media.fileName,
                      ...(media.caption ? { caption: media.caption } : {}),
                    };
          return (await send(jid, content, quote))?.key?.id ?? null;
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
