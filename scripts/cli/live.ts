import { z } from 'zod';
import { createInterface } from 'node:readline';
import { WebSocket } from 'ws';
import { audioDevices } from './audio.ts';
import { coordinator, session } from './session.ts';
import type { RequestOptions } from './input.ts';
import type { Command } from './catalog.ts';

export async function live(c: Command, r: RequestOptions) {
  if (r.audio && (r.pcm || r.raw)) throw new Error('Use --audio on its own for device audio.');
  if (r.audio && c.id === 'voice.live' && !['darwin', 'linux'].includes(process.platform))
    throw new Error('Use --pcm with an external microphone on this system.');
  if (r.pcm && process.stdin.isTTY) throw new Error('Pipe 16 kHz mono PCM16 into --pcm.');
  if (r.output || r.data)
    throw new Error('Pipe live output to a file instead of --output or --data.');
  if (r.raw && process.stdout.isTTY) throw new Error('Pipe --raw to a player or file.');
  const origin = coordinator();
  session(origin, r.headers, r.path);
  await new Promise<void>((resolve, reject) => {
    const socket = new WebSocket(origin.replace(/^http/, 'ws') + r.path, {
      headers: Object.fromEntries(r.headers),
      handshakeTimeout: 15000,
      maxPayload: 8 * 1024 * 1024,
    });
    let input: ReturnType<typeof createInterface> | undefined;
    function fail(error: Error) {
      reject(error);
      socket.terminate();
    }
    let carry = Buffer.alloc(0);
    function send(chunk: Buffer) {
      if (socket.readyState !== WebSocket.OPEN) return;
      if (socket.bufferedAmount > 1024 * 1024) return fail(new Error('Voice input fell behind.'));
      const buffer = Buffer.concat([carry, chunk]);
      const size = buffer.length - (buffer.length % 2);
      if (size) socket.send(buffer.subarray(0, size), { binary: true });
      carry = buffer.subarray(size);
    }
    const devices = r.audio ? audioDevices(c.id === 'voice.live', send, fail) : undefined;
    const stop = () => {
      devices?.close();
      socket.terminate();
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    const timer = r.timeout
      ? setTimeout(() => fail(new Error('Live connection timed out.')), r.timeout * 1000)
      : undefined;
    socket.on('error', fail);
    socket.on('close', (code, reason) => {
      clearTimeout(timer);
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
      devices?.close();
      input?.close();
      process.stdin.pause();
      if (code === 1000 || code === 1001) resolve();
      else reject(new Error('Connection closed ' + code + ' ' + JSON.stringify(reason.toString())));
    });
    socket.on('message', (frame, binary) => {
      const bytes = Array.isArray(frame)
        ? Buffer.concat(frame)
        : Buffer.isBuffer(frame)
          ? frame
          : Buffer.from(frame);
      if (devices && binary) return devices.play(bytes);
      if (r.raw) {
        if (binary) process.stdout.write(bytes);
        else console.error(JSON.stringify(bytes.toString()));
      } else {
        const text = bytes.toString();
        let frame: z.JSONType;
        if (binary) frame = { base64: bytes.toString('base64') };
        else
          try {
            frame = z.json().parse(JSON.parse(text));
          } catch {
            frame = { text };
          }
        devices?.control(frame);
        console.log(JSON.stringify(frame));
      }
      if (process.stdout.writableLength > 16 * 1024 * 1024)
        fail(new Error('The live output fell behind.'));
    });
    socket.on('open', () => {
      if (c.id === 'phone.listen') return;
      if (c.id === 'voice.live')
        socket.send(JSON.stringify({ type: 'hello', inputSampleRate: 16000 }));
      if (r.pcm) {
        process.stdin.on('data', send);
        process.stdin.on('error', fail);
        process.stdin.on('end', () => {
          if (carry.length) return fail(new Error('Incomplete PCM16 sample.'));
          if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'commit' }));
        });
        return;
      }
      input = createInterface({ input: process.stdin, terminal: false });
      input.on('line', (line) => {
        try {
          if (socket.bufferedAmount > 16 * 1024 * 1024)
            throw new Error('The live connection fell behind.');
          const data = z.record(z.string(), z.json()).parse(JSON.parse(line));
          if (Object.hasOwn(data, 'base64'))
            socket.send(Buffer.from(z.base64().parse(data.base64), 'base64'), { binary: true });
          else socket.send(JSON.stringify(data));
        } catch {
          fail(new Error('Send one JSON frame per line within the live buffer limit.'));
        }
      });
    });
  });
}
