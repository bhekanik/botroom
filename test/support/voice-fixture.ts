import { createServer } from 'node:http';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import type { AddressInfo } from 'node:net';

export const GROQ_A = 'gsk_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
export const GROQ_B = 'gsk_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
export const DG_A = 'dg0aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
export const DG_B = 'dg0bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
export const MP3 = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(400, 7)]);
export const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(4000, 1)]);

export type SpeechCall = {
  path: string;
  query: Record<string, string>;
  auth: string;
  type: string | undefined;
  fields?: Record<string, FormDataEntryValue>;
  file?: { name: string; type: string; size: number };
  audioType?: string | undefined;
  audioBytes?: number;
  text?: string;
};
type Answer = { status: number; delayMs: number; delayUntil: Promise<unknown> | null };

export async function fakeSpeechProvider({ keys = [GROQ_A, GROQ_B, DG_A, DG_B] } = {}) {
  const calls: SpeechCall[] = [];
  const state: {
    stt: Answer & {
      body: { text: string; duration: number; segments: { end: number; no_speech_prob: number }[] };
    };
    tts: Answer & { type: string; body: Buffer | string };
  } = {
    stt: {
      status: 200,
      delayMs: 0,
      delayUntil: null,
      body: {
        text: ' Hello there. ',
        duration: 12.4,
        segments: [{ end: 12.4, no_speech_prob: 0.01 }],
      },
    },
    tts: { status: 200, delayMs: 0, type: 'audio/mpeg', body: MP3, delayUntil: null },
  };
  const server = createServer(async (req, res) => {
    const auth = (req.headers.authorization ?? '').replace(/^(Bearer|Token) /, '');
    const url = new URL(req.url!, 'http://x');
    const call: SpeechCall = {
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      auth,
      type: req.headers['content-type'],
    };
    calls.push(call);
    const send = (status: number, body: unknown, type = 'application/json') => {
      res.writeHead(status, { 'content-type': type });
      res.end(
        Buffer.isBuffer(body) ? body : typeof body === 'string' ? body : JSON.stringify(body),
      );
    };
    if (!keys.includes(auth)) return send(401, { error: `bad key ${auth}` });
    if (url.pathname === '/groq/models' || url.pathname === '/dg/v1/projects')
      return send(200, { data: [] });
    if (url.pathname === '/groq/audio/transcriptions') {
      const form = await new Request('http://x/', {
        method: 'POST',
        headers: req.headers as Record<string, string>,
        body: Readable.toWeb(req) as ReadableStream,
        duplex: 'half',
      } as RequestInit).formData();
      const file = form.get('file') as File;
      call.fields = Object.fromEntries(
        [...form.entries()].filter(([, v]) => typeof v === 'string'),
      );
      call.file = { name: file.name, type: file.type, size: file.size };
      if (state.stt.delayUntil) await state.stt.delayUntil;
      else await new Promise((resolve) => setTimeout(resolve, state.stt.delayMs));
      return send(
        state.stt.status,
        state.stt.status === 200 ? state.stt.body : { error: { message: `secret ${auth}` } },
      );
    }
    if (url.pathname === '/dg/v1/listen') {
      let size = 0;
      for await (const chunk of req as AsyncIterable<Buffer>) size += chunk.length;
      call.audioType = req.headers['content-type'];
      call.audioBytes = size;
      return send(
        state.stt.status,
        state.stt.status === 200
          ? {
              metadata: { duration: state.stt.body.duration },
              results: { channels: [{ alternatives: [{ transcript: state.stt.body.text }] }] },
            }
          : { err: auth },
      );
    }
    if (url.pathname === '/dg/v1/speak') {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      call.text = (JSON.parse(raw) as { text: string }).text;
      if (state.tts.delayUntil) await state.tts.delayUntil;
      else await new Promise((resolve) => setTimeout(resolve, state.tts.delayMs));
      return send(
        state.tts.status,
        state.tts.status === 200 ? state.tts.body : { err: auth },
        state.tts.status === 200 ? state.tts.type : 'application/json',
      );
    }
    return send(404, {});
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    calls,
    state,
    endpoints: { groq: `${origin}/groq`, deepgram: `${origin}/dg` },
    origin,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  };
}

export function silentWav(seconds = 0.4, rate = 8000) {
  const samples = Math.round(seconds * rate),
    data = samples * 2,
    header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data, 40);
  return Buffer.concat([header, Buffer.alloc(data)]);
}
