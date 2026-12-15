import { createHash } from 'node:crypto';
import { COMPUTER_FILE_BYTES, COMPUTER_FILE_CHUNK_BYTES } from './protocol/computer-files.ts';

export type ComputerFileChunkMessage = { id?: unknown; index?: unknown; data?: unknown };
export type ComputerFileInputEnvelope = { chunks?: unknown; bytes?: unknown; hash?: unknown };
type PendingFileInput<Socket> = {
  socket: Socket;
  at: number;
  parts: Buffer[];
  bytes: number;
  spoiled: boolean;
  timer: NodeJS.Timeout;
};

const fail = () =>
  Object.assign(new Error('invalid_computer_file_input'), {
    code: 'invalid_computer_file_input',
    definitive: true,
  });

export class ComputerFileInputs<Socket = unknown> {
  declare now: () => number;
  declare pending: Map<string, PendingFileInput<Socket>>;
  constructor({ now = Date.now }: { now?: () => number } = {}) {
    this.now = now;
    this.pending = new Map();
  }
  remove(id: string) {
    clearTimeout(this.pending.get(id)?.timer);
    this.pending.delete(id);
  }
  expire() {
    for (const [id, entry] of this.pending) if (this.now() - entry.at >= 30_000) this.remove(id);
  }
  chunk(socket: Socket, message: ComputerFileChunkMessage) {
    this.expire();
    if (typeof message.id !== 'string' || !/^[A-Za-z0-9-]{1,100}$/.test(message.id)) return;
    let entry = this.pending.get(message.id);
    if (!entry) {
      if (this.pending.size >= 8) return;
      entry = {
        socket,
        at: this.now(),
        parts: [],
        bytes: 0,
        spoiled: false,
        timer: setTimeout(() => this.remove(message.id as string), 30_000),
      };
      entry.timer.unref();
      this.pending.set(message.id, entry);
    }
    if (entry.socket !== socket || entry.spoiled) return;
    const data = message.data;
    if (
      message.index !== entry.parts.length ||
      typeof data !== 'string' ||
      data.length > 49152 ||
      data.length % 4 !== 0 ||
      (entry.parts.length && entry.parts.at(-1)!.length !== COMPUTER_FILE_CHUNK_BYTES)
    ) {
      entry.spoiled = true;
      entry.parts = [];
      return;
    }
    const bytes = Buffer.from(data, 'base64');
    entry.bytes += bytes.length;
    if (entry.bytes > COMPUTER_FILE_BYTES || bytes.toString('base64') !== data) {
      entry.spoiled = true;
      entry.parts = [];
      return;
    }
    entry.parts.push(bytes);
  }
  take(socket: Socket, id: string, input: ComputerFileInputEnvelope | null | undefined) {
    this.expire();
    const entry = this.pending.get(id);
    if (entry?.socket === socket) this.remove(id);
    if (
      !entry ||
      entry.socket !== socket ||
      entry.spoiled ||
      input?.chunks !== entry.parts.length ||
      input.bytes !== entry.bytes
    )
      throw fail();
    const bytes = Buffer.concat(entry.parts);
    if (createHash('sha256').update(bytes).digest('hex') !== input.hash) throw fail();
    return bytes;
  }
  drop(socket: Socket) {
    for (const [id, entry] of this.pending) if (entry.socket === socket) this.remove(id);
  }
  close() {
    for (const id of this.pending.keys()) this.remove(id);
  }
}
