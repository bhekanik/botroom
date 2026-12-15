import type { Row } from '@/transcript';
import { repliesAfter } from './fresh-replies';
import { speakableText } from './speech-text';

type BotRow = Extract<Row, { kind: 'bot' }>;

export function runText(
  rows: readonly Row[],
  baselineNewest: string | null,
  baseline: ReadonlySet<string>,
): string {
  const bots = rows.filter((row): row is BotRow => row.kind === 'bot');
  const fresh = repliesAfter(bots, baselineNewest, baseline).map((row) => row.text.trim());
  const live = rows.findLast((row) => row.kind === 'live');
  const writing = live?.kind === 'live' ? live.text.trim() : '';
  const last = fresh.at(-1) ?? '';
  const parts = writing && !last.startsWith(writing) ? [...fresh, writing] : fresh;
  return parts.filter(Boolean).join('\n\n');
}

export function stableMarkdownPrefix(text: string, done: boolean): string {
  if (done) return text;
  const lines = text.split('\n');
  let inFence = false;
  let fenceStartLine = -1;
  let fenceChar = '';
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i]!.trimStart();
    if (!inFence) {
      const open = trimmed.match(/^(`{3,}|~{3,})/);
      if (open) {
        inFence = true;
        fenceStartLine = i;
        fenceChar = open[1]![0]!;
      }
    } else if (trimmed.startsWith(fenceChar.repeat(3))) {
      inFence = false;
      fenceStartLine = -1;
      fenceChar = '';
    }
  }
  const activeLines = inFence && fenceStartLine >= 0 ? lines.slice(0, fenceStartLine) : lines;
  let lastNonEmpty = activeLines.length - 1;
  while (lastNonEmpty >= 0 && !activeLines[lastNonEmpty]!.trim()) lastNonEmpty--;
  if (lastNonEmpty >= 0 && /^\s*\|/.test(activeLines[lastNonEmpty]!)) {
    let tableStart = lastNonEmpty;
    while (tableStart > 0 && /^\s*\|/.test(activeLines[tableStart - 1]!)) {
      tableStart--;
    }
    return activeLines.slice(0, tableStart).join('\n');
  }
  return activeLines.join('\n');
}

const ABBREVIATIONS = /(?:^|[\s(])(?:Dr|Mr|Mrs|Ms|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e|Fig|No)$/i;
const NUMBERED_MARKER = /(?:^|\n)\s*\d{1,3}$/;

function isSentenceBoundary(text: string, index: number): boolean {
  const ch = text[index]!;
  if (ch === '\n') return text[index + 1] === '\n';
  if (ch !== '.' && ch !== '!' && ch !== '?' && ch !== '…') return false;
  const next = text[index + 1];
  if (next === undefined || !/\s/.test(next)) return false;
  if (ch === '.') {
    const before = text.slice(Math.max(0, index - 16), index);
    if (ABBREVIATIONS.test(before)) return false;
    if (NUMBERED_MARKER.test(before)) return false;
    if (/\d$/.test(before) && next !== undefined && /\d/.test(next)) return false;
  }
  return true;
}

export function nextSpeech(
  said: number,
  text: string,
  done: boolean,
): { said: number; speak: string } {
  const stable = stableMarkdownPrefix(text, done);
  const speakable = speakableText(stable);
  const from = Math.min(said, speakable.length);
  let end = from;
  if (done) {
    end = speakable.length;
  } else {
    for (let i = from; i < speakable.length; i++) {
      if (isSentenceBoundary(speakable, i)) {
        end = i + 1;
      }
    }
  }
  return { said: end, speak: speakable.slice(from, end).trim() };
}
