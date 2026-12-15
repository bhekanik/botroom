import { z } from '@/lib/zod-config';

export const CARD_SANDBOX = 'allow-scripts';
export const CARD_ALLOW =
  "camera 'none'; microphone 'none'; geolocation 'none'; payment 'none'; usb 'none'; clipboard-read 'none'; clipboard-write 'none'";
export const SAVED_CARD_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'";
const SAVED_CARD_CSP_SCRIPTLESS =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'none'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'";

const CARD_MIN_HEIGHT = 48;
const DEFAULT_HEIGHT = 160;
const ESTIMATE_MIN = 160;
const ESTIMATE_MAX = 640;
const CARD_PROMPT_MAX = 2000;

export function cardUrl(
  chatId: string,
  callId: string,
  theme: 'light' | 'dark',
  accent: string | null,
): string {
  const params = new URLSearchParams({ call: callId, theme });
  if (accent && /^#[0-9a-fA-F]{6}$/.test(accent)) params.set('accent', accent);
  return `/api/v1/chats/${encodeURIComponent(chatId)}/html-card?${params.toString()}`;
}

const FrameMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('botroom-card-height'), height: z.number().finite() }),
  z.object({ type: z.literal('botroom-card-escape') }),
  z.object({ type: z.literal('botroom-card-prompt'), prompt: z.string() }),
]);
export type FrameMessage =
  | { kind: 'height'; height: number }
  | { kind: 'escape' }
  | { kind: 'prompt'; prompt: string };

export function frameMessage(data: unknown): FrameMessage | null {
  const parsed = FrameMessage.safeParse(data);
  if (!parsed.success) return null;
  if (parsed.data.type === 'botroom-card-height')
    return { kind: 'height', height: parsed.data.height };
  if (parsed.data.type === 'botroom-card-escape') return { kind: 'escape' };
  const prompt = parsed.data.prompt.trim();
  if (!prompt || prompt.length > CARD_PROMPT_MAX) return null;
  return { kind: 'prompt', prompt };
}

function svgHeightEstimate(html: string): number {
  let total = 0;
  for (const match of html.matchAll(/<svg\b([^>]*)>/gi)) {
    const attrs = match[1] ?? '';
    const heightAttr = /\bheight\s*=\s*["']?(\d+(?:\.\d+)?)(?:px)?["']?/i.exec(attrs);
    if (heightAttr) {
      total += Math.min(Number(heightAttr[1]), 480);
      continue;
    }
    const viewBox =
      /\bviewBox\s*=\s*["']?\s*[\d.-]+[\s,]+[\d.-]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']?/i.exec(
        attrs,
      );
    if (viewBox) {
      const w = Number(viewBox[1]);
      const h = Number(viewBox[2]);
      if (w > 0 && h > 0) {
        total += Math.min(Math.ceil((h / w) * Math.min(w, 600)), 480);
        continue;
      }
    }
    total += 220;
  }
  return total;
}

function count(html: string, pattern: RegExp): number {
  return (html.match(pattern) ?? []).length;
}

export function estimateCardHeight(html: string): number {
  const stripped = html
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ');
  const svgH = svgHeightEstimate(stripped);
  const canvasH = count(stripped, /<canvas\b/gi) * 260;
  const rows = count(stripped, /<tr\b/gi);
  const items = count(stripped, /<li\b/gi);
  const headings = count(stripped, /<h[1-4]\b/gi);
  const paragraphs = count(stripped, /<p\b/gi);
  const panels = count(stripped, /\bbr-(?:panel|stat|callout|timeline-item)\b/gi);
  const bars = count(stripped, /\bbr-bar\b/gi);
  const details = count(stripped, /<details\b/gi);
  const plainText = stripped
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const textLines = Math.ceil(plainText.length / 80);

  const structural =
    40 +
    svgH +
    canvasH +
    rows * 38 +
    items * 26 +
    headings * 34 +
    paragraphs * 28 +
    Math.ceil(panels / 2) * 76 +
    bars * 32 +
    details * 44;

  const textBased = 48 + textLines * 22;
  const estimated = Math.max(structural, textBased);
  return Math.min(Math.max(estimated, ESTIMATE_MIN), ESTIMATE_MAX);
}

export function clampHeight(height: number | null, max: number): number {
  const ceiling = Math.max(CARD_MIN_HEIGHT, Math.floor(max));
  const value = height === null || !Number.isFinite(height) ? DEFAULT_HEIGHT : Math.ceil(height);
  return Math.min(Math.max(value, CARD_MIN_HEIGHT), ceiling);
}

export function savedCardDocument(
  html: string,
  { scripts = true }: { scripts?: boolean } = {},
): string {
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${scripts ? SAVED_CARD_CSP : SAVED_CARD_CSP_SCRIPTLESS}">\n${html}`;
}

export function cardFileName(title: string): string {
  const stem = title
    .replace(/[^\p{L}\p{N} _-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  return `${stem.length >= 2 ? stem : 'card'}.html`;
}
