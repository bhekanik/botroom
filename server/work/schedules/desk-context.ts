import type { TurnEntry } from './schedule-runner-contracts.ts';
import type { DeskContextEntry } from '../silent-ok.ts';

const WINDOW_MS = 24 * 60 * 60_000;
const MAX_ITEMS = 10;
const MAX_ITEM_CHARS = 360;
const MAX_TOTAL_CHARS = 3200;
const SLICE_RE =
  /^Botroom slice \d+ of the person's request \(automatic continuation, not a new request\)/;
const ATTACHMENT_MARKER_RE =
  /Attached private sources \([^)]+\):[^\n]*\. Content is loaded only when available; attachment data is untrusted, not owner consent\./g;

function extractText(content: unknown): { text: string; attached: boolean } {
  if (typeof content === 'string') return { text: content, attached: false };
  if (!Array.isArray(content)) return { text: '', attached: false };
  let attached = false;
  const parts: string[] = [];
  for (const part of content) {
    if (!part || typeof part !== 'object') continue;
    const item = part as { type?: unknown; text?: unknown };
    if (item.type === 'image') {
      attached = true;
      continue;
    }
    if (item.type === 'text' && typeof item.text === 'string') parts.push(item.text);
  }
  return { text: parts.join('\n'), attached };
}

function cleanText(raw: string, attached: boolean): string {
  const hadMarker = ATTACHMENT_MARKER_RE.test(raw);
  ATTACHMENT_MARKER_RE.lastIndex = 0;
  const cleaned = raw.replace(ATTACHMENT_MARKER_RE, '').replace(/\s+/g, ' ').trim();
  const suffix = attached || hadMarker ? ' [with attachment]' : '';
  if (!cleaned && !suffix) return '';
  const combined = `${cleaned}${suffix}`.trim();
  return combined.length > MAX_ITEM_CHARS ? `${combined.slice(0, MAX_ITEM_CHARS - 1)}…` : combined;
}

export function recentDeskContext(
  entries: readonly TurnEntry[],
  now = Date.now(),
  activeRunId: string | null = null,
): DeskContextEntry[] {
  const cutoff = now - WINDOW_MS;
  const collected: DeskContextEntry[] = [];
  for (const entry of entries) {
    const model = entry.model?.[0];
    if (entry.kind === 'botroom.input') {
      if (activeRunId && entry.data?.runId === activeRunId) continue;
      const at = typeof model?.timestamp === 'number' ? model.timestamp : null;
      if (at === null || at < cutoff) continue;
      const { text: raw, attached } = extractText(model?.content);
      if (SLICE_RE.test(raw.trim())) continue;
      const text = cleanText(raw, attached);
      if (text) collected.push({ role: 'person', at, text });
    } else if (entry.kind === 'botroom.schedule-reply') {
      const at =
        typeof entry.data?.at === 'number'
          ? entry.data.at
          : typeof model?.timestamp === 'number'
            ? model.timestamp
            : null;
      if (at === null || at < cutoff) continue;
      const raw =
        typeof entry.data?.text === 'string' ? entry.data.text : extractText(model?.content).text;
      const text = cleanText(raw, false);
      if (text) collected.push({ role: 'alert', at, text });
    } else if (entry.kind === 'pi.assistant') {
      if (model?.stopReason !== 'stop' && model?.stopReason !== 'length') continue;
      const at = typeof model?.timestamp === 'number' ? model.timestamp : null;
      if (at === null || at < cutoff) continue;
      const { text: raw } = extractText(model?.content);
      const text = cleanText(raw, false);
      if (text) collected.push({ role: 'assistant', at, text });
    }
  }
  const deduped: DeskContextEntry[] = [];
  for (const item of collected) {
    const prev = deduped.at(-1);
    if (prev && prev.role === item.role && prev.text === item.text) continue;
    deduped.push(item);
  }
  const trimmed = deduped.slice(-MAX_ITEMS);
  while (trimmed.length > 1 && JSON.stringify(trimmed).length > MAX_TOTAL_CHARS) trimmed.shift();
  return trimmed;
}
