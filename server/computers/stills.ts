import { frameOf } from '../../workers/protocol/computer-browse.ts';
import type { ComputerAction } from './manager.ts';

export type StillImage = { mimeType: string; bytes: Buffer };
export type Still = {
  botId: string | null;
  line: string;
  image: StillImage | null;
  version: number;
};
export type StillFrame = { mimeType?: unknown; data?: unknown; [field: string]: unknown };
export type StillStep = {
  computerId: unknown;
  botId?: string | null;
  action: ComputerAction | null | undefined;
  frame?: StillFrame | null;
  screen?: StillFrame | null;
};

const MAX_SCREEN_BYTES = 8 * 1024 * 1024;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_HOST = 80;

export function stepWords(action: ComputerAction | null | undefined): string | null {
  switch (action?.type) {
    case 'browse':
      switch (action.op) {
        case 'open': {
          try {
            return `opening ${new URL(action.url).hostname.slice(0, MAX_HOST)}`;
          } catch {
            return 'opening a page';
          }
        }
        case 'read':
          return 'reading a page';
        case 'click':
          return 'clicking';
        case 'fill':
        case 'secret_fill':
          return 'typing';
        case 'back':
          return 'going back';
        default:
          return null;
      }
    case 'screenshot':
      return 'looking at the screen';
    case 'click':
      return 'clicking';
    case 'type':
      return 'typing';
    case 'press':
      return 'pressing keys';
    case 'scroll':
      return 'scrolling';
    case 'shell':
      return 'running a command';
    default:
      return null;
  }
}

const screenOf = (result: StillFrame | null | undefined): StillImage | null => {
  if (
    result?.mimeType !== 'image/png' ||
    typeof result.data !== 'string' ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(result.data)
  )
    return null;
  const bytes = Buffer.from(result.data, 'base64');
  return bytes.length > PNG.length &&
    bytes.length <= MAX_SCREEN_BYTES &&
    bytes.subarray(0, PNG.length).equals(PNG)
    ? { mimeType: 'image/png', bytes }
    : null;
};

export class ComputerStills {
  #entries = new Map<string, Still>();
  #versions = 0;

  record({ computerId, botId, action, frame = null, screen = null }: StillStep): Still | null {
    const line = stepWords(action);
    if (typeof computerId !== 'string' || !line) return null;
    const jpeg = frame ? frameOf(frame.data) : null;
    const picture = jpeg
      ? { mimeType: jpeg.mimeType, bytes: Buffer.from(jpeg.data, 'base64') }
      : screenOf(screen);
    const before = this.#entries.get(computerId);
    const entry: Still = {
      botId: botId ?? null,
      line,
      image: picture ?? before?.image ?? null,
      version: picture ? ++this.#versions : (before?.version ?? 0),
    };
    this.#entries.set(computerId, entry);
    return entry;
  }

  describe(computerId: string): { line: string; version: number | null } | null {
    const entry = this.#entries.get(computerId);
    return entry ? { line: entry.line, version: entry.image ? entry.version : null } : null;
  }

  image(computerId: string): StillImage | null {
    const entry = this.#entries.get(computerId);
    return entry?.image ? { mimeType: entry.image.mimeType, bytes: entry.image.bytes } : null;
  }

  dropBot(botId: string | null): void {
    for (const [id, entry] of this.#entries) if (entry.botId === botId) this.#entries.delete(id);
  }
  keep(computerIds: Iterable<string>): void {
    const live = new Set(computerIds);
    for (const id of this.#entries.keys()) if (!live.has(id)) this.#entries.delete(id);
  }
}
