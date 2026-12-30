import { spawn } from 'node:child_process';
import { ApplicationFailure } from '../../access/index.ts';
import { isOggOpus, WHATSAPP_MAX_MEDIA_BYTES } from './media-mime.ts';
import type { ResolvedWhatsAppOutboundMedia, SynthesizeWhatsAppVoiceNote } from './tools.ts';

function cleanVoiceNoteText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

type SpeakVoice = {
  speak(
    account: string,
    input: {
      text: string;
      botId?: string | null;
      chatId?: string | null;
      signal?: AbortSignal | null;
      fallbackAfterMs?: number;
    },
  ): Promise<{ bytes: Buffer; type: string } | { browser: true }>;
};

const FFMPEG_TIMEOUT_MS = 15_000;
const FALLBACK_VOICE_AFTER_MS = 25_000;

function extForAudioMime(mime: string): string {
  const base = mime.split(';')[0]!.trim().toLowerCase();
  if (base === 'audio/ogg') return 'ogg';
  if (base === 'audio/mpeg') return 'mp3';
  if (base === 'audio/wav' || base === 'audio/x-wav') return 'wav';
  if (base === 'audio/mp4') return 'm4a';
  if (base === 'audio/aac') return 'aac';
  if (base === 'audio/webm') return 'webm';
  return 'bin';
}

export function transcodeToOggOpus(
  inputBytes: Buffer,
  signal?: AbortSignal | null,
  ffmpegBin = 'ffmpeg',
): Promise<Buffer | null> {
  if (isOggOpus(inputBytes)) return Promise.resolve(inputBytes);
  if (signal?.aborted) return Promise.resolve(null);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: Buffer | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };
    const proc = spawn(
      ffmpegBin,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        'pipe:0',
        '-vn',
        '-ac',
        '1',
        '-ar',
        '48000',
        '-c:a',
        'libopus',
        '-b:a',
        '32k',
        '-application',
        'voip',
        '-f',
        'ogg',
        'pipe:1',
      ],
      { stdio: ['pipe', 'pipe', 'ignore'] },
    );
    const onAbort = () => {
      try {
        proc.kill('SIGKILL');
      } catch {}
      finish(null);
    };
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {}
      finish(null);
    }, FFMPEG_TIMEOUT_MS);
    timer.unref?.();
    signal?.addEventListener('abort', onAbort, { once: true });

    const chunks: Buffer[] = [];
    let total = 0;
    proc.stdout.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > WHATSAPP_MAX_MEDIA_BYTES) {
        try {
          proc.kill('SIGKILL');
        } catch {}
        finish(null);
        return;
      }
      chunks.push(chunk);
    });
    proc.on('error', () => finish(null));
    proc.on('close', (code) => {
      if (code !== 0) {
        finish(null);
        return;
      }
      const out = Buffer.concat(chunks, total);
      finish(isOggOpus(out) ? out : null);
    });
    proc.stdin.on('error', () => {});
    proc.stdin.end(inputBytes);
  });
}

export function createWhatsAppVoiceNoteSynthesizer(
  voice: SpeakVoice,
  options: {
    transcode?: (bytes: Buffer, signal?: AbortSignal | null) => Promise<Buffer | null>;
  } = {},
): SynthesizeWhatsAppVoiceNote {
  const transcode = options.transcode ?? ((bytes, signal) => transcodeToOggOpus(bytes, signal));
  return async ({
    account,
    text,
    botId,
    chatId,
    signal,
  }): Promise<ResolvedWhatsAppOutboundMedia> => {
    const spokenText = cleanVoiceNoteText(text);
    if (!spokenText) {
      throw new ApplicationFailure('invalid_input', 'There is nothing speakable in message.');
    }
    const audio = await voice.speak(account, {
      text: spokenText,
      botId,
      chatId,
      signal: signal ?? null,
      fallbackAfterMs: FALLBACK_VOICE_AFTER_MS,
    });
    if (!('bytes' in audio) || !Buffer.isBuffer(audio.bytes)) {
      throw new ApplicationFailure(
        'unavailable',
        'Voice note synthesis requires a server text-to-speech provider. Check Settings → Voice.',
      );
    }
    const opus = await transcode(audio.bytes, signal);
    if (opus) {
      return {
        bytes: opus,
        fileName: 'voice-note.ogg',
        mime: 'audio/ogg',
      };
    }
    const ext = extForAudioMime(audio.type);
    return {
      bytes: audio.bytes,
      fileName: `voice-note.${ext}`,
      mime: audio.type,
    };
  };
}
