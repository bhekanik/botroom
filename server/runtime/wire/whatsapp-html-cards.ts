import { renderSafeSvgToPng } from '../../connectors/index.ts';
import type { TranscriptEntryLike } from '../../voice/index.ts';

export type TurnHtmlCard = {
  title: string;
  html: string;
};

export type RenderedWhatsAppCardImage = {
  title: string;
  fileName: string;
  png: Buffer;
};

const MAX_WHATSAPP_CARD_IMAGES = 4;
const MAX_NON_SVG_TEXT_CHARS = 120;
const INTERACTIVE_OR_RICH_TAG_RE =
  /<\s*(?:script|input|button|select|textarea|form|table|canvas|iframe|video|audio|object|embed)\b/i;
const SVG_BLOCK_RE = /<svg\b[^>]*>[\s\S]*?<\/svg\s*>/gi;

type RawBlock = {
  type?: unknown;
  id?: unknown;
  name?: unknown;
  arguments?: unknown;
};

type RawMessage = {
  role?: unknown;
  toolCallId?: unknown;
  isError?: unknown;
  content?: unknown;
};

function turnSliceEntries(
  entries: readonly TranscriptEntryLike[],
  sliceIds: ReadonlySet<string>,
): TranscriptEntryLike[] {
  let start = -1;
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i]!;
    if (entry.kind === 'botroom.input' && typeof entry.data?.runId === 'string') {
      if (sliceIds.has(entry.data.runId)) {
        start = i;
      } else if (start !== -1) {
        break;
      }
    }
  }
  if (start < 0) return [];
  let end = entries.length;
  for (let i = start + 1; i < entries.length; i++) {
    const entry = entries[i]!;
    if (
      entry.kind === 'botroom.input' &&
      typeof entry.data?.runId === 'string' &&
      !sliceIds.has(entry.data.runId)
    ) {
      end = i;
      break;
    }
  }
  return entries.slice(start + 1, end);
}

export function extractTurnHtmlCards(
  entries: readonly TranscriptEntryLike[],
  sliceIds: ReadonlySet<string>,
): TurnHtmlCard[] {
  const turn = turnSliceEntries(entries, sliceIds);
  if (!turn.length) return [];
  const calls: Array<{ id: string; title: string; html: string }> = [];
  const succeeded = new Set<string>();
  for (const entry of turn) {
    const model = (entry as { model?: unknown }).model;
    if (!Array.isArray(model)) continue;
    for (const raw of model as RawMessage[]) {
      if (raw?.role === 'assistant' && Array.isArray(raw.content)) {
        for (const block of raw.content as RawBlock[]) {
          if (block?.type !== 'toolCall' || block.name !== 'show_html') continue;
          if (typeof block.id !== 'string' || !block.id) continue;
          const args = block.arguments as { title?: unknown; html?: unknown } | null | undefined;
          if (typeof args?.title !== 'string' || typeof args?.html !== 'string') continue;
          const title = args.title.trim();
          const html = args.html.trim();
          if (title && html) calls.push({ id: block.id, title, html });
        }
      } else if (
        raw?.role === 'toolResult' &&
        typeof raw.toolCallId === 'string' &&
        raw.isError !== true
      ) {
        succeeded.add(raw.toolCallId);
      }
    }
  }
  return calls.filter((call) => succeeded.has(call.id)).map(({ title, html }) => ({ title, html }));
}

export function extractStandaloneSvg(html: string): string | null {
  const trimmed = html.trim();
  if (!trimmed || INTERACTIVE_OR_RICH_TAG_RE.test(trimmed)) return null;
  const matches = trimmed.match(SVG_BLOCK_RE);
  if (!matches || matches.length !== 1) return null;
  const svg = matches[0]!;
  const outside = trimmed
    .replace(svg, '')
    .replace(/<!doctype[^>]*>/gi, '')
    .replace(/<head\b[^>]*>[\s\S]*?<\/head\s*>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?[a-z][a-z0-9:-]*(?:\s[^>]*)?>/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (outside.length > MAX_NON_SVG_TEXT_CHARS) return null;
  return svg;
}

function pngFileName(title: string, index: number): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `${slug || `card-${index + 1}`}.png`;
}

export function renderWhatsAppHtmlCards(cards: readonly TurnHtmlCard[]): {
  images: RenderedWhatsAppCardImage[];
  hasUnrenderedCards: boolean;
} {
  const images: RenderedWhatsAppCardImage[] = [];
  let hasUnrenderedCards = false;
  for (let i = 0; i < cards.length; i++) {
    const card = cards[i]!;
    if (images.length >= MAX_WHATSAPP_CARD_IMAGES) {
      hasUnrenderedCards = true;
      continue;
    }
    const svg = extractStandaloneSvg(card.html);
    if (!svg) {
      hasUnrenderedCards = true;
      continue;
    }
    try {
      const png = renderSafeSvgToPng(svg, undefined, card.title);
      images.push({ title: card.title, fileName: pngFileName(card.title, i), png });
    } catch {
      hasUnrenderedCards = true;
    }
  }
  return { images, hasUnrenderedCards };
}
