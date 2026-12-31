import type { AuthenticationState } from 'baileys';
import type { DatabaseSync } from 'node:sqlite';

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

export type WhatsAppConnectionStatus =
  | 'disconnected'
  | 'pairing'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'logged_out'
  | 'error';

export type WhatsAppPairingMode = 'qr' | 'code';

export type WhatsAppVoiceReplies = 'auto' | 'always' | 'never';

export type WhatsAppQuote = { waMessageId: string; text: string };

export type WhatsAppPlace = {
  latitude: number;
  longitude: number;
  name?: string | null;
  address?: string | null;
};

export type WhatsAppContactCard = {
  name: string;
  phone: string;
  organization?: string | null;
};

export type WhatsAppConnectionRow = {
  account: string;
  ownerPhone: string;
  botPhone: string | null;
  botJid: string | null;
  defaultBotId: string | null;
  voiceReplies: WhatsAppVoiceReplies;
  followUps: boolean;
  linkedAt: number | null;
  welcomedAt: number | null;
  status: WhatsAppConnectionStatus;
  lastError: string | null;
  lastConnectedAt: number | null;
  lastMessageAt: number | null;
  createdAt: number;
  updatedAt: number;
};

export type WhatsAppSettingsView = {
  storage: boolean;
  connected: boolean;
  status: WhatsAppConnectionStatus;
  ownerPhone: string | null;
  botPhone: string | null;
  defaultBotId: string | null;
  voiceReplies: WhatsAppVoiceReplies;
  followUps: boolean;
  qr: string | null;
  pairingCode: string | null;
  pairingMode: WhatsAppPairingMode | null;
  lastError: string | null;
  lastConnectedAt: string | null;
  lastMessageAt: string | null;
};

export type WhatsAppSendPriority = 'reply' | 'ack' | 'tool';

export type WhatsAppSendInput = {
  message: string;
  botId?: string | null;
  botName?: string | null;
  chatId?: string | null;
  chatUrl?: string | null;
  includeLink?: boolean;
  runId?: string | null;
  priority?: WhatsAppSendPriority;
  quote?: WhatsAppQuote | null;
};

export type WhatsAppOutboundMediaKind = 'image' | 'document' | 'audio' | 'video';

export type WhatsAppOutboundMediaPayload = {
  kind: WhatsAppOutboundMediaKind;
  bytes: Buffer;
  mime: string;
  fileName: string;
  caption?: string;
};

export type WhatsAppSendMediaInput = {
  bytes: Buffer;
  fileName: string;
  mime?: string | null;
  caption?: string | null;
  botId?: string | null;
  botName?: string | null;
  chatId?: string | null;
  chatUrl?: string | null;
  includeLink?: boolean;
  runId?: string | null;
  priority?: WhatsAppSendPriority;
  quote?: WhatsAppQuote | null;
  introduced?: boolean;
};

export type WhatsAppSendMediaResult = {
  status: 'sent';
  to: string;
  from: string | null;
  mediaKind: WhatsAppOutboundMediaKind;
  fileName: string;
  mime: string;
  bytes: number;
  messageIds: string[];
};

export type WhatsAppSendResult = {
  status: 'sent';
  to: string;
  from: string | null;
  chunks: number;
  messageIds: string[];
};

export type WhatsAppPoll = { question: string; options: string[] };

export type WhatsAppCard =
  | { place: WhatsAppPlace }
  | { contact: WhatsAppContactCard }
  | { poll: WhatsAppPoll };

export type WhatsAppPollInput = WhatsAppPoll & {
  priority?: WhatsAppSendPriority;
  botId?: string | null;
  botName?: string | null;
  chatId?: string | null;
  runId?: string | null;
};

export type WhatsAppInboundMedia = {
  kind: 'audio' | 'image' | 'document' | 'video' | 'sticker' | 'unsupported';
  mime: string | null;
  fileName: string | null;
  caption: string;
  seconds?: number | null;
  preview?: Buffer | null;
  download?: () => Promise<Buffer>;
};

export type WhatsAppInboundMessage = {
  waMessageId: string;
  senderJid: string;
  senderPhone: string | null;
  text: string;
  quotedMessageId: string | null;
  quotedText?: string | null;
  quotedMedia?: WhatsAppInboundMedia | null;
  forwarded?: boolean;
  media?: WhatsAppInboundMedia | null;
  timestampMs: number | null;
};

export type WhatsAppInboundActionKind =
  | { kind: 'reaction'; targetId: string; emoji: string }
  | { kind: 'edit'; targetId: string; text: string }
  | { kind: 'delete'; targetId: string }
  | { kind: 'vote'; targetId: string; options: string[] }
  | { kind: 'call'; callId: string };

export type WhatsAppInboundAction = WhatsAppInboundActionKind & {
  senderJid: string;
  senderPhone: string | null;
  timestampMs: number | null;
};

export type WhatsAppOwnerAction = WhatsAppInboundActionKind & {
  account: string;
  sentAt: number;
};

export type WhatsAppOwnerInboundEvent = {
  account: string;
  waMessageId: string;
  senderJid: string;
  senderPhone: string;
  text: string;
  quotedMessageId: string | null;
  quotedText: string | null;
  quotedMedia?: WhatsAppInboundMedia | null;
  forwarded?: boolean;
  media: WhatsAppInboundMedia | null;
  sentAt?: number;
  late?: boolean;
  forBot?: string;
};

export type WhatsAppDisconnectKind =
  | 'logged_out'
  | 'restart_required'
  | 'version_outdated'
  | 'connection_replaced'
  | 'transient';

export type WhatsAppTransportHandlers = {
  onQr: (qr: string) => void;
  onPairingCode: (code: string) => void;
  onOpen: (info: { botJid: string | null; botPhone: string | null }) => void;
  onClose: (info: {
    kind: WhatsAppDisconnectKind;
    statusCode: number | null;
    reason: string;
  }) => void;
  onDecryptError: () => void;
  onLog?: (text: string) => void;
  onInboundMessage?: (message: WhatsAppInboundMessage) => void;
  onInboundAction?: (action: WhatsAppInboundAction) => void;
};

export type WhatsAppTransportSession = {
  sendText: (jid: string, text: string, quote?: WhatsAppQuote | null) => Promise<string | null>;
  sendMedia?: (
    jid: string,
    media: WhatsAppOutboundMediaPayload,
    quote?: WhatsAppQuote | null,
  ) => Promise<string | null>;
  sendPoll?: (
    jid: string,
    poll: { question: string; options: string[] },
  ) => Promise<{ id: string; message: string } | null>;
  sendLocation?: (jid: string, place: WhatsAppPlace) => Promise<string | null>;
  sendContact?: (jid: string, contact: WhatsAppContactCard) => Promise<string | null>;
  declineCall?: (callId: string, from: string) => Promise<void>;
  editText?: (jid: string, waMessageId: string, text: string) => Promise<void>;
  sendPresence?: (jid: string, state: 'composing' | 'paused') => Promise<void>;
  sendReaction?: (jid: string, waMessageId: string, emoji: string) => Promise<void>;
  markRead?: (jid: string, waMessageId: string) => Promise<void>;
  warmLid?: (jid: string) => Promise<void>;
  logout: () => Promise<void>;
  close: () => Promise<void>;
};

export type WhatsAppTransportConnectOptions = {
  account: string;
  auth: AuthenticationState;
  saveCreds: () => Promise<void>;
  pairingPhoneDigits?: string | null;
  loadMessage?: (waMessageId: string) => string | null;
  handlers: WhatsAppTransportHandlers;
};

export type WhatsAppTransport = {
  connect: (options: WhatsAppTransportConnectOptions) => Promise<WhatsAppTransportSession>;
};

export type WhatsAppOptions = {
  db: DatabaseSync;
  secret?: unknown;
  transport?: WhatsAppTransport;
  autoConnect?: boolean;
  rehearsal?: boolean;
  chunkDelayMs?: number;
  reconnectWaitMs?: number;
  now?: () => number;
  onChange?: (account: string) => void;
  onLog?: (message: string) => void;
  onInbound?: (event: WhatsAppOwnerInboundEvent) => Promise<void> | void;
};
