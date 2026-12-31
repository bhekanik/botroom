import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { firstWebpFrame } from './whatsapp-webp.ts';

const run = promisify(execFile);
const FFMPEG_TIMEOUT_MS = 30_000;
const SHEET_FRAMES = 6;
const MEDIA_FORMATS = [
  'mov',
  'matroska',
  'ogg',
  'mp3',
  'wav',
  'gif',
  'png_pipe',
  'jpeg_pipe',
  'webp_pipe',
  'bmp_pipe',
  'tiff_pipe',
].join(',');

export type WhatsAppMediaReader = {
  picture(bytes: Buffer): Promise<Buffer | null>;
  photo(bytes: Buffer): Promise<Buffer | null>;
  frames(bytes: Buffer, seconds: number | null): Promise<Buffer | null>;
  sound(bytes: Buffer): Promise<Buffer | null>;
};

async function convert(bytes: Buffer, args: string[], outputName: string): Promise<Buffer | null> {
  const folder = await mkdtemp(path.join(tmpdir(), 'botroom-wa-'));
  try {
    const input = path.join(folder, 'input');
    const output = path.join(folder, outputName);
    await writeFile(input, bytes, { mode: 0o600 });
    await run(
      'ffmpeg',
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-nostdin',
        '-protocol_whitelist',
        'file',
        '-format_whitelist',
        MEDIA_FORMATS,
        '-i',
        input,
        ...args,
        '-y',
        output,
      ],
      { timeout: FFMPEG_TIMEOUT_MS },
    );
    const converted = await readFile(output);
    return converted.length ? converted : null;
  } catch {
    return null;
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => {});
  }
}

export const ffmpegMediaReader: WhatsAppMediaReader = {
  picture: (bytes) => convert(firstWebpFrame(bytes) ?? bytes, ['-frames:v', '1'], 'picture.png'),
  photo: (bytes) =>
    convert(
      bytes,
      [
        '-vf',
        "scale='min(2560,iw)':'min(2560,ih)':force_original_aspect_ratio=decrease",
        '-frames:v',
        '1',
        '-q:v',
        '3',
      ],
      'photo.jpg',
    ),
  frames: (bytes, seconds) => {
    const every = Math.max(0.2, (seconds || 1) / SHEET_FRAMES);
    return convert(
      bytes,
      [
        '-an',
        '-vf',
        `fps=1/${every.toFixed(3)},scale=480:480:force_original_aspect_ratio=decrease,pad=480:480:(ow-iw)/2:(oh-ih)/2,tile=3x2`,
        '-frames:v',
        '1',
        '-q:v',
        '4',
      ],
      'frames.jpg',
    );
  },
  sound: (bytes) =>
    convert(
      bytes,
      ['-vn', '-ac', '1', '-ar', '16000', '-c:a', 'libopus', '-b:a', '24k'],
      'sound.ogg',
    ),
};
