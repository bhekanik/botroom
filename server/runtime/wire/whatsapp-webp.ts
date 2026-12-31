const RIFF_HEADER = 12;
const CHUNK_HEADER = 8;
const FRAME_HEADER = 16;
const ALPHA_FLAG = 0x10;
const MAX_CHUNKS = 64;

type Chunk = { name: string; whole: Buffer; data: Buffer };

function chunksOf(bytes: Buffer, from: number): Chunk[] {
  const chunks: Chunk[] = [];
  for (let at = from; at + CHUNK_HEADER <= bytes.length && chunks.length < MAX_CHUNKS;) {
    const size = bytes.readUInt32LE(at + 4);
    const start = at + CHUNK_HEADER;
    const end = start + size + (size % 2);
    if (start + size > bytes.length) break;
    chunks.push({
      name: bytes.toString('latin1', at, at + 4),
      whole: bytes.subarray(at, end),
      data: bytes.subarray(start, start + size),
    });
    at = end;
  }
  return chunks;
}

function chunk(name: string, data: Buffer): Buffer {
  const header = Buffer.alloc(CHUNK_HEADER);
  header.write(name, 'latin1');
  header.writeUInt32LE(data.length, 4);
  return Buffer.concat([header, data, Buffer.alloc(data.length % 2)]);
}

export function firstWebpFrame(bytes: Buffer): Buffer | null {
  if (bytes.toString('latin1', 0, 4) !== 'RIFF' || bytes.toString('latin1', 8, 12) !== 'WEBP')
    return null;
  const frame = chunksOf(bytes, RIFF_HEADER).find(({ name }) => name === 'ANMF');
  if (!frame || frame.data.length <= FRAME_HEADER) return null;
  const picture = chunksOf(frame.data, FRAME_HEADER).filter(({ name }) =>
    ['ALPH', 'VP8 ', 'VP8L'].includes(name),
  );
  if (!picture.length) return null;
  const extended = Buffer.alloc(10);
  extended[0] = picture.some(({ name }) => name === 'ALPH') ? ALPHA_FLAG : 0;
  frame.data.copy(extended, 4, 6, 12);
  const body = Buffer.concat([
    Buffer.from('WEBP', 'latin1'),
    ...(extended[0] ? [chunk('VP8X', extended)] : []),
    ...picture.map(({ whole }) => whole),
  ]);
  return chunk('RIFF', body);
}
