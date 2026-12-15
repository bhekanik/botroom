import { createHash } from 'node:crypto';
import { PAGE_BUNDLE, pageFileType, pagePathProblem } from '../../workers/protocol/pages-files.ts';

type OpenStream = { at: number; parts: Buffer[]; bytes: number; spoiled: boolean };
export type PageChunk = { index?: unknown; data?: unknown };
export type PageManifest = {
  kind: string;
  files?: unknown;
  bytes?: unknown;
  chunks?: unknown;
  hash?: unknown;
  skipped?: unknown;
  skippedCount?: unknown;
};
export type VerifiedPageFile = { path: string; type: string | null; bytes: Buffer };
export type VerifiedPage = {
  at: number;
  kind: string;
  files: VerifiedPageFile[];
  skipped: string[];
  skippedCount: number;
};

const HELD_MS = 15 * 60_000;
const MAX_FRAME_BASE64 = Math.ceil((36 * 1024) / 3) * 4;

const typeOf = (path: string, kind: string): string | null =>
  pageFileType(path) ?? (kind === 'file' && /\.md$/i.test(path) ? 'text/markdown' : null);

export class PageBundles {
  declare now: () => number;
  declare open: Map<string, OpenStream>;
  declare done: Map<string, VerifiedPage>;
  constructor({ now = Date.now }: { now?: () => number } = {}) {
    this.now = now;
    this.open = new Map();
    this.done = new Map();
  }

  expire(): void {
    const cutoff = this.now() - HELD_MS;
    for (const map of [this.open, this.done])
      for (const [id, held] of map) if (held.at < cutoff) map.delete(id);
  }

  chunk(jobId: string, message: PageChunk | null | undefined): void {
    this.expire();
    let held = this.open.get(jobId);
    if (!held) {
      held = { at: this.now(), parts: [], bytes: 0, spoiled: false };
      this.open.set(jobId, held);
    }
    if (held.spoiled) return;
    const data = message?.data;
    if (
      message?.index !== held.parts.length ||
      typeof data !== 'string' ||
      data.length > MAX_FRAME_BASE64 ||
      data.length % 4 !== 0
    ) {
      held.spoiled = true;
      held.parts = [];
      return;
    }
    const part = Buffer.from(data, 'base64');
    held.bytes += part.length;
    if (held.bytes > PAGE_BUNDLE.bytes) {
      held.spoiled = true;
      held.parts = [];
      return;
    }
    held.parts.push(part);
  }

  settle(jobId: string, manifest: PageManifest): string | null {
    const held = this.open.get(jobId);
    this.open.delete(jobId);
    if (!held || held.spoiled)
      return 'The page did not arrive whole. Nothing was published. Try again.';
    const files = manifest?.files;
    if (
      !['file', 'folder'].includes(manifest?.kind) ||
      !Array.isArray(files) ||
      !files.length ||
      files.length > PAGE_BUNDLE.files
    )
      return 'The computer sent a list of files that Botroom cannot accept.';
    let total = 0;
    const seen = new Set<string>();
    for (const file of files) {
      if (!file || !Number.isSafeInteger(file.bytes) || file.bytes < 0)
        return 'The computer sent a list of files that Botroom cannot accept.';
      const problem = pagePathProblem(file.path);
      if (problem) return problem;
      if (!typeOf(file.path, manifest.kind))
        return `“${file.path}” is not a file type a page can hold.`;
      if (seen.has(file.path)) return `“${file.path}” is listed twice.`;
      seen.add(file.path);
      total += file.bytes;
    }
    const bytes = Buffer.concat(held.parts);
    if (
      total !== bytes.length ||
      manifest.bytes !== bytes.length ||
      manifest.chunks !== held.parts.length ||
      manifest.hash !== createHash('sha256').update(bytes).digest('hex')
    ) {
      return 'The page did not arrive whole. Nothing was published. Try again.';
    }
    if (manifest.kind === 'folder' && !seen.has('index.html'))
      return 'The folder needs an index.html at its top level.';
    let at = 0;
    const out: VerifiedPageFile[] = files.map((file) => {
      const slice = bytes.subarray(at, at + file.bytes);
      at += file.bytes;
      return { path: file.path, type: typeOf(file.path, manifest.kind), bytes: slice };
    });
    const skipped: string[] = Array.isArray(manifest.skipped)
      ? manifest.skipped
          .filter((name): name is string => typeof name === 'string')
          .slice(0, 20)
          .map((name) => name.slice(0, 200))
      : [];
    this.done.set(jobId, {
      at: this.now(),
      kind: manifest.kind,
      files: out,
      skipped,
      skippedCount: Number.isSafeInteger(manifest.skippedCount)
        ? (manifest.skippedCount as number)
        : skipped.length,
    });
    return null;
  }

  take(jobId: string): VerifiedPage | null {
    this.expire();
    const found = this.done.get(jobId) ?? null;
    this.done.delete(jobId);
    return found;
  }

  drop(jobId: string): void {
    this.open.delete(jobId);
    this.done.delete(jobId);
  }
}
