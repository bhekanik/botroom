import { randomUUID } from 'node:crypto';
import type { WhatsAppInboundMedia } from '../../connectors/index.ts';
import { FILE_LIMITS } from '../../conversation/index.ts';

export type WhatsAppMediaDeps = {
  voice?: {
    transcribe: (
      account: string,
      input: {
        bytes: Buffer<ArrayBuffer>;
        type?: string | null;
        botId?: string | null;
        chatId?: string | null;
      },
    ) => Promise<unknown>;
  };
  attachments?: {
    upload: (input: {
      chatId: string;
      accountId: string;
      id: string;
      name: string;
      mime: string;
      bytes: Buffer;
    }) => Promise<{ id: string }>;
  };
  policy?: {
    decide: (
      request: { action: string; resource: string },
      principals: string[],
    ) => { decision: string };
  };
  chatPrincipals?: (chatId: string, botId: string) => string[];
  log?: (chatId: string, kind: string, text: string) => void;
};

export type PreparedWhatsAppMedia =
  | { kind: 'ready'; text: string; attachmentIds: string[] }
  | { kind: 'reply'; message: string };

const MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024;
const EXTENSION_BY_MIME: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'application/json': 'json',
};

function defaultFileName(media: WhatsAppInboundMedia): string {
  if (media.fileName?.trim()) return media.fileName.trim();
  const baseMime = (media.mime ?? '').split(';')[0]!.trim().toLowerCase();
  const ext = EXTENSION_BY_MIME[baseMime] ?? (media.kind === 'image' ? 'jpg' : 'bin');
  return media.kind === 'image' ? `whatsapp-photo.${ext}` : `whatsapp-file.${ext}`;
}

function toArrayBufferNodeBuffer(bytes: Buffer): Buffer<ArrayBuffer> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return Buffer.from(copy.buffer);
}

export async function prepareWhatsAppMedia(
  deps: WhatsAppMediaDeps,
  input: {
    account: string;
    chatId: string;
    botId: string;
    text: string;
    media: WhatsAppInboundMedia | null;
  },
): Promise<PreparedWhatsAppMedia> {
  const { media, text, account, chatId, botId } = input;
  if (!media) return { kind: 'ready', text, attachmentIds: [] };

  if (media.kind === 'unsupported') {
    const label = media.fileName || media.mime || 'that media type';
    return {
      kind: 'reply',
      message: `I received ${label} on WhatsApp, which isn’t supported yet. Send text, a voice note, a photo, or a document instead.`,
    };
  }

  if (!media.download) {
    return {
      kind: 'reply',
      message:
        'I received your attachment on WhatsApp, but it could not be downloaded. Try sending it again or upload it in Botroom.',
    };
  }

  let bytes: Buffer;
  try {
    bytes = await media.download();
  } catch (error) {
    deps.log?.(
      chatId,
      'whatsapp',
      `WhatsApp media download failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    return {
      kind: 'reply',
      message:
        'I couldn’t download that WhatsApp attachment. Please send it again or upload it in Botroom.',
    };
  }
  if (!bytes.length || bytes.length > MAX_DOWNLOAD_BYTES) {
    return {
      kind: 'reply',
      message: 'That WhatsApp attachment is empty or too large (limit 25 MB).',
    };
  }

  if (media.kind === 'audio') {
    if (!deps.voice) {
      return {
        kind: 'reply',
        message:
          'Voice note transcription isn’t enabled yet. Set up a speech-to-text provider in Settings → Voice, or send a text message.',
      };
    }
    try {
      const result = (await deps.voice.transcribe(account, {
        bytes: toArrayBufferNodeBuffer(bytes),
        type: media.mime ?? 'audio/ogg',
        botId,
        chatId,
      })) as { text?: unknown } | null | undefined;
      const hasText = Boolean(result && typeof result === 'object' && 'text' in result);
      const transcript = typeof result?.text === 'string' ? result.text.trim() : '';
      if (!transcript) {
        return {
          kind: 'reply',
          message: hasText
            ? 'I couldn’t hear any words in that voice note. Try again or send a text message.'
            : 'Voice note transcription needs a server speech-to-text provider. Configure one in Settings → Voice, or send a text message.',
        };
      }
      const combined = text
        ? `${text}\n\n[Voice note transcript]: ${transcript}`
        : `[Voice note transcript]: ${transcript}`;
      return { kind: 'ready', text: combined, attachmentIds: [] };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      deps.log?.(chatId, 'whatsapp', `WhatsApp voice transcription failed: ${detail}`);
      return {
        kind: 'reply',
        message: /not configured|no .*provider|key|enabled/i.test(detail)
          ? 'Voice note transcription isn’t configured yet. Add a speech-to-text provider in Settings → Voice, or send a text message.'
          : `I couldn’t transcribe that voice note: ${detail}`,
      };
    }
  }

  if (!deps.attachments) {
    return {
      kind: 'reply',
      message:
        'Attachments aren’t available on WhatsApp in this setup yet. Upload the file in Botroom instead.',
    };
  }

  if (deps.policy && deps.chatPrincipals) {
    const decision = deps.policy.decide(
      { action: 'inspect', resource: 'attachments' },
      deps.chatPrincipals(chatId, botId),
    );
    if (decision.decision !== 'allow') {
      return {
        kind: 'reply',
        message: 'Attachments are blocked by this bot’s policy. Open Botroom to check access.',
      };
    }
  }

  const mime = (media.mime ?? (media.kind === 'image' ? 'image/jpeg' : 'application/octet-stream'))
    .split(';')[0]!
    .trim()
    .toLowerCase();
  const limit =
    mime === 'text/plain'
      ? FILE_LIMITS.textBytes
      : ['image/png', 'image/jpeg'].includes(mime)
        ? FILE_LIMITS.imageBytes
        : FILE_LIMITS.fileBytes;
  if (bytes.length > limit) {
    const limitMb = Math.max(1, Math.round(limit / (1024 * 1024)));
    return {
      kind: 'reply',
      message: `That ${media.kind === 'image' ? 'photo' : 'file'} is larger than the ${limitMb} MB attachment limit.`,
    };
  }

  const name = defaultFileName(media);
  try {
    const uploaded = await deps.attachments.upload({
      chatId,
      accountId: account,
      id: randomUUID(),
      name,
      mime,
      bytes,
    });
    const prompt =
      text ||
      (media.kind === 'image'
        ? 'I sent a photo via WhatsApp.'
        : `I sent a file (${name}) via WhatsApp.`);
    return { kind: 'ready', text: prompt, attachmentIds: [uploaded.id] };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    deps.log?.(chatId, 'whatsapp', `WhatsApp attachment upload failed: ${detail}`);
    return {
      kind: 'reply',
      message: `I couldn’t attach ${name}: ${detail}`,
    };
  }
}
