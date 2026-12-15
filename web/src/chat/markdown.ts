import DOMPurify from 'dompurify';
import { Marked, type Tokens } from 'marked';
import remend from 'remend';
import {
  faviconSrc,
  imageSlot,
  videoOf,
  videoSlot,
  type FaviconSlot,
  type MediaSignatures,
  type MediaSlot,
  type Video,
  type VideoSlot,
} from '@/transcript';
import { mathExtensions, type Katex } from './math';

const OPTIONS = {
  USE_PROFILES: { html: true, mathMl: true },
  FORBID_TAGS: ['img', 'video', 'audio', 'style', 'input', 'button', 'form'],
  FORBID_ATTR: ['style'],
};

const REMEND_OPTIONS = {
  linkMode: 'text-only' as const,
  images: false,
};

let hooked = false;
function ensureHook() {
  if (hooked) return;
  hooked = true;
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A') {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
  });
}

export type ReplyRender = {
  html: string;
  nonce: string;
  slots: MediaSlot[];
  favicons: FaviconSlot[];
  trailing: VideoSlot[];
};
export type ReplyRenderOptions = { live?: boolean; katex?: Katex | null };

const slotMarker = (nonce: string, index: number) =>
  `<span class="media-slot" data-media-slot="${nonce}-${index}"></span>`;
const faviconMarker = (nonce: string, index: number) =>
  `<span class="link-favicon-slot" data-favicon-slot="${nonce}-${index}"></span>`;
const escapeAttr = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function renderReply(
  content: string,
  media: MediaSignatures | undefined,
  favicons?: MediaSignatures | undefined,
  options?: ReplyRenderOptions,
): ReplyRender {
  ensureHook();
  const source = options?.live ? remend(content, REMEND_OPTIONS) : content;
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const nonce = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const slots: MediaSlot[] = [];
  const faviconSlots: FaviconSlot[] = [];
  const inline: VideoSlot[] = [];
  const standalone = new Set<string>();
  const key = (video: Video) => `${video.provider}:${video.id}`;
  const parser = new Marked({ breaks: true, async: false });
  parser.use({
    extensions: mathExtensions(options?.katex ?? null),
    renderer: {
      image({ href, title, text }) {
        slots.push(imageSlot(href, text, title ?? null, media));
        return slotMarker(nonce, slots.length - 1);
      },
      paragraph({ tokens }) {
        const meaningful = tokens.filter(
          (token) => !(token.type === 'text' && !token.raw.trim()) && token.type !== 'br',
        );
        const only =
          meaningful.length === 1 && meaningful[0]!.type === 'link'
            ? (meaningful[0] as Tokens.Link)
            : null;
        const video = only ? videoOf(only.href) : null;
        if (!only || !video) return false;
        standalone.add(key(video));
        slots.push(videoSlot(only.href, video, only.text, media));
        return `<div>${slotMarker(nonce, slots.length - 1)}</div>\n`;
      },
      link({ href, title, text, tokens }) {
        const video = videoOf(href);
        if (video) inline.push(videoSlot(href, video, text, media));
        const icon = faviconSrc(href, favicons);
        if (!icon) return false;
        const idx = faviconSlots.length;
        faviconSlots.push(icon);
        const body = tokens ? this.parser.parseInline(tokens) : escapeAttr(text);
        const titleAttr = title ? ` title="${escapeAttr(title)}"` : '';
        return `<a href="${escapeAttr(href)}"${titleAttr} class="link-with-favicon">${faviconMarker(nonce, idx)}${body}</a>`;
      },
    },
  });
  const html = DOMPurify.sanitize(parser.parse(source) as string, OPTIONS);
  const seen = new Set(standalone);
  const trailing = inline.filter((slot) => {
    const k = key(slot.video);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return { html, nonce, slots, favicons: faviconSlots, trailing };
}
