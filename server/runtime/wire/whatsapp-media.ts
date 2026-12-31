import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { plainReason } from './whatsapp-send-errors.ts';
import type { WhatsAppInboundMedia, WhatsAppOwnerInboundEvent } from '../../connectors/index.ts';
import { FILE_LIMITS } from '../../conversation/index.ts';
import { KeyedLock } from '../../store/index.ts';
import type { WhatsAppMediaReader } from './whatsapp-media-read.ts';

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
  reader?: WhatsAppMediaReader;
  chatPrincipals?: (chatId: string, botId: string) => string[];
  log?: (chatId: string | null, kind: string, text: string) => void;
};

type MediaTarget = { botId: string | null; chatId: string | null };

export type WhatsAppFile = { name: string; mime: string; bytes: Buffer };

export type WhatsAppItem = {
  event: WhatsAppOwnerInboundEvent;
  text: string;
  files: WhatsAppFile[];
  spoken: boolean;
  words: string;
  problem: string | null;
};

const MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024;
const LARGE_PHOTO_BYTES = 2 * 1024 * 1024;
const TRANSCRIBE_RETRY_MS = 1_500;
const TRANSCRIBE_ATTEMPTS = 12;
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
const DOWNLOAD_TIMEOUT_MS = 60_000;
const TRANSCRIBE_TIMEOUT_MS = 3 * 60_000;
const transcriptions = new KeyedLock();
const VOICE_SETUP =
  'Voice notes need a speech-to-text provider. Add one in Settings → Tools → Voice in Botroom, or send a text message.';

export const VOICE_TRANSCRIPT_MARK = '[Voice note transcript]:';

class UnreadableMedia extends Error {}

const baseMime = (media: WhatsAppInboundMedia, fallback: string) =>
  (media.mime ?? fallback).split(';')[0]!.trim().toLowerCase();

function fileNameOf(media: WhatsAppInboundMedia, mime: string): string {
  if (media.fileName?.trim()) return media.fileName.trim();
  const ext = EXTENSION_BY_MIME[mime] ?? (media.kind === 'image' ? 'jpg' : 'bin');
  return media.kind === 'image' ? `whatsapp-photo.${ext}` : `whatsapp-file.${ext}`;
}

function ownBuffer(bytes: Buffer): Buffer<ArrayBuffer> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return Buffer.from(copy.buffer);
}

async function inTime<T>(work: Promise<T>, limitMs: number): Promise<T> {
  const stop = new AbortController();
  try {
    return await Promise.race([
      work,
      sleep(limitMs, undefined, { signal: stop.signal, ref: false }).then(() => {
        throw new Error('It took too long.');
      }),
    ]);
  } finally {
    stop.abort();
  }
}

async function download(deps: WhatsAppMediaDeps, media: WhatsAppInboundMedia): Promise<Buffer> {
  let bytes: Buffer;
  try {
    if (!media.download) throw new Error('No download is available.');
    bytes = await inTime(media.download(), DOWNLOAD_TIMEOUT_MS);
  } catch (error) {
    deps.log?.(
      null,
      'whatsapp',
      `WhatsApp media download failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    throw new UnreadableMedia('I couldn’t download that attachment. Please send it again.');
  }
  if (!bytes.length)
    throw new UnreadableMedia('That attachment arrived empty. Please send it again.');
  if (bytes.length > MAX_DOWNLOAD_BYTES)
    throw new UnreadableMedia('That attachment is over the 25 MB limit. Send a smaller version.');
  return bytes;
}

async function transcribe(
  deps: WhatsAppMediaDeps,
  account: string,
  bytes: Buffer,
  type: string,
  target: MediaTarget,
): Promise<string> {
  const { voice } = deps;
  if (!voice) throw new UnreadableMedia(VOICE_SETUP);
  return transcriptions.run(account, async () => {
    for (let attempt = 1; ; attempt++) {
      try {
        const result = (await inTime(
          Promise.resolve(voice.transcribe(account, { bytes: ownBuffer(bytes), type, ...target })),
          TRANSCRIBE_TIMEOUT_MS,
        )) as { text?: unknown } | null | undefined;
        if (!result || typeof result !== 'object' || !('text' in result))
          throw new UnreadableMedia(VOICE_SETUP);
        return typeof result.text === 'string' ? result.text.trim() : '';
      } catch (error) {
        if (error instanceof UnreadableMedia) throw error;
        const busy = (error as { code?: unknown } | null)?.code === 'busy';
        if (busy && attempt < TRANSCRIBE_ATTEMPTS) {
          await sleep(TRANSCRIBE_RETRY_MS);
          continue;
        }
        const detail = error instanceof Error ? error.message : String(error);
        deps.log?.(null, 'whatsapp', `WhatsApp voice transcription failed: ${detail}`);
        throw new UnreadableMedia(
          /not configured|no .*provider|key|enabled/i.test(detail)
            ? VOICE_SETUP
            : `I couldn’t turn that recording into words. ${plainReason(detail) ?? 'Send it again, or type it instead.'}`,
        );
      }
    }
  });
}

type ReadMedia = {
  text: string;
  files: WhatsAppFile[];
  spoken: boolean;
  words?: string;
};

async function readMedia(
  deps: WhatsAppMediaDeps,
  account: string,
  media: WhatsAppInboundMedia,
  text: string,
  target: MediaTarget,
): Promise<ReadMedia> {
  if (media.kind === 'unsupported')
    throw new UnreadableMedia(
      'I can’t open that kind of WhatsApp message. Send it as text, a photo, a voice note, a video or a file instead.',
    );
  const bytes = await download(deps, media);
  if (media.kind === 'audio') {
    const words = await transcribe(deps, account, bytes, media.mime ?? 'audio/ogg', target);
    if (!words)
      throw new UnreadableMedia(
        'I couldn’t hear any words in that voice note. Try again or send a text message.',
      );
    const transcript = `${VOICE_TRANSCRIPT_MARK} ${words}`;
    return {
      text: text ? `${text}\n\n${transcript}` : transcript,
      files: [],
      spoken: true,
      words,
    };
  }
  if (media.kind === 'sticker') {
    const picture = (await deps.reader?.picture(bytes)) ?? media.preview ?? null;
    if (!picture)
      throw new UnreadableMedia('I couldn’t open that sticker. Tell me in words instead.');
    return {
      text: text || '[I sent a sticker. Read it as a reaction to the conversation.]',
      files: [{ name: 'whatsapp-sticker.png', mime: 'image/png', bytes: picture }],
      spoken: false,
    };
  }
  if (media.kind === 'video') {
    const [frames, sound] = await Promise.all([
      deps.reader?.frames(bytes, media.seconds ?? null) ?? null,
      deps.reader?.sound(bytes) ?? null,
    ]);
    const picture = frames ?? media.preview ?? null;
    const words = sound
      ? await transcribe(deps, account, sound, 'audio/ogg', target).catch(() => '')
      : '';
    const about = [
      media.seconds ? `${media.seconds} seconds` : null,
      frames
        ? 'the picture shows frames in order'
        : picture
          ? 'the picture is the first frame'
          : null,
    ]
      .filter(Boolean)
      .join(', ');
    return {
      text: [
        text || 'I sent a video via WhatsApp.',
        `[Video${about ? `: ${about}` : ''}]`,
        words ? `[What is said in the video]: ${words}` : null,
      ]
        .filter(Boolean)
        .join('\n\n'),
      files: [
        ...(picture
          ? [
              {
                name: 'whatsapp-video-frames.jpg',
                mime: 'image/jpeg',
                bytes: picture,
              },
            ]
          : []),
        {
          name: fileNameOf(media, 'video/mp4'),
          mime: baseMime(media, 'video/mp4'),
          bytes,
        },
      ],
      spoken: false,
    };
  }
  let mime = baseMime(media, media.kind === 'image' ? 'image/jpeg' : 'application/octet-stream');
  let content = bytes;
  let name = fileNameOf(media, mime);
  if (['image/jpeg', 'image/png'].includes(mime) && bytes.length > LARGE_PHOTO_BYTES) {
    const photo = await deps.reader?.photo(bytes);
    if (photo) {
      content = photo;
      mime = 'image/jpeg';
      name = `${name.replace(/\.[^.]+$/, '')}.jpg`;
    }
  } else if (/^image\/(?:webp|gif|bmp|tiff)$/.test(mime)) {
    const picture = await deps.reader?.picture(bytes);
    if (picture) {
      content = picture;
      mime = 'image/png';
      name = `${name.replace(/\.[^.]+$/, '')}.png`;
    }
  }
  return {
    text:
      text ||
      (media.kind === 'image'
        ? 'I sent a photo via WhatsApp.'
        : `I sent a file (${name}) via WhatsApp.`),
    files: [{ name, mime, bytes: content }],
    spoken: false,
  };
}

export async function readWhatsAppItem(
  deps: WhatsAppMediaDeps,
  event: WhatsAppOwnerInboundEvent,
  target: MediaTarget,
): Promise<WhatsAppItem> {
  const item: WhatsAppItem = {
    event,
    text: event.text,
    files: [],
    spoken: false,
    words: '',
    problem: null,
  };
  try {
    if (event.media)
      Object.assign(item, await readMedia(deps, event.account, event.media, event.text, target));
    const { quotedMedia } = event;
    if (quotedMedia && ['image', 'document', 'video', 'sticker'].includes(quotedMedia.kind)) {
      const quoted = await readMedia(deps, event.account, quotedMedia, '', target).catch(
        () => null,
      );
      if (quoted) item.files.push(...quoted.files);
    }
  } catch (error) {
    if (!(error instanceof UnreadableMedia)) throw error;
    item.problem = error.message;
  }
  return item;
}

function limitOf(mime: string): number {
  if (mime === 'text/plain') return FILE_LIMITS.textBytes;
  return ['image/png', 'image/jpeg'].includes(mime)
    ? FILE_LIMITS.imageBytes
    : FILE_LIMITS.fileBytes;
}

const sizeLabel = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.round(bytes / 1024)} KB`
    : `${Math.round(bytes / (1024 * 1024))} MB`;

export async function attachWhatsAppFiles(
  deps: WhatsAppMediaDeps,
  input: {
    account: string;
    chatId: string;
    botId: string;
    files: readonly WhatsAppFile[];
  },
): Promise<{ ids: string[]; problems: string[] }> {
  const { account, chatId, botId, files } = input;
  const ids: string[] = [];
  const problems: string[] = [];
  if (!files.length) return { ids, problems };
  if (!deps.attachments)
    return {
      ids,
      problems: ['Files can’t be opened in this setup. Upload the file in Botroom instead.'],
    };
  if (deps.policy && deps.chatPrincipals) {
    const { decision } = deps.policy.decide(
      { action: 'inspect', resource: 'attachments' },
      deps.chatPrincipals(chatId, botId),
    );
    if (decision !== 'allow')
      return {
        ids,
        problems: ['Files are turned off for this bot. Open Botroom to check its access.'],
      };
  }
  for (const { name, mime, bytes } of files) {
    const limit = limitOf(mime);
    if (bytes.length > limit) {
      problems.push(`${name} is over the ${sizeLabel(limit)} limit, so I left it out.`);
      continue;
    }
    try {
      const uploaded = await deps.attachments.upload({
        chatId,
        accountId: account,
        id: randomUUID(),
        name,
        mime,
        bytes,
      });
      ids.push(uploaded.id);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      deps.log?.(chatId, 'whatsapp', `WhatsApp attachment upload failed: ${detail}`);
      problems.push(
        `I couldn’t open ${name}. ${plainReason(detail) ?? 'Send it again, or upload it in Botroom.'}`,
      );
    }
  }
  return { ids, problems };
}
