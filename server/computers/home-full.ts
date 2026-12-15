export type LargestFile = { path: string; bytes: number };

type SentFile = { path?: unknown; bytes: number } | null | undefined;

export const LARGEST_LIMIT = 10;
export const HOME_FULL_ASK =
  'Tell the person once and name them. Delete files only if they say yes.';

export function largestOf(value: unknown): LargestFile[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.slice(0, LARGEST_LIMIT).flatMap((entry: SentFile): LargestFile[] => {
    if (
      !entry ||
      typeof entry !== 'object' ||
      typeof entry.path !== 'string' ||
      !Number.isSafeInteger(entry.bytes) ||
      entry.bytes < 0
    )
      return [];
    const path = entry.path
      .replace(/\p{Cf}/gu, '')
      .replace(/\p{Cc}/gu, ' ')
      .trim()
      .slice(0, 200);
    return path ? [{ path, bytes: entry.bytes }] : [];
  });
}

export function sizeOf(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  if (bytes >= 1e3) return `${Math.round(bytes / 1e3)} KB`;
  return `${bytes} B`;
}

export function largestSentence(value: unknown): string {
  const largest = largestOf(value) ?? [];
  if (!largest.length) return '';
  return `Its largest files are ${largest.map((item) => `${item.path} (${sizeOf(item.bytes)})`).join(', ')}.`;
}
