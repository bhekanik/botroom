import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { Resvg } from '@resvg/resvg-js';
import type { z } from 'zod';
import { ApplicationFailure } from '../../access/index.ts';
import type { GmailInlineImage } from '../../../contracts/index.ts';
import { botChatUrl, isOwnOnlyEmail, withBotroomEmailFooter } from './gmail-attribution.ts';

export type GmailInlineImageInput = z.output<typeof GmailInlineImage>;
export type ResolvedInlineImage = { cid: string; png: Buffer };

export const MAX_INLINE_PNG_BYTES = 512 * 1024;
export const MAX_TOTAL_INLINE_PNG_BYTES = 1_536 * 1024;
export const DEFAULT_INLINE_SVG_WIDTH = 1120;
const MAX_INLINE_SVG_HEIGHT = 3200;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const INLINE_IMAGE_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const MAX_STORED_INLINE_IMAGES = 2000;
const TOKEN_RE = /^[a-f0-9]{64}$/;

const FORBIDDEN_SVG_TAG_RE =
  /<\s*(?:script|foreignobject|iframe|object|embed|image|audio|video|applet|meta|link|base)\b|<!\s*(?:doctype|entity)\b/i;
const EVENT_HANDLER_RE = /\bon[a-z]+\s*=/i;
const FORBIDDEN_SCHEME_RE = /(?:javascript|vbscript|data|file)\s*:/i;
const EXTERNAL_URL_RE = /\b(?:href|xlink:href|src)\s*=\s*["']\s*(?!#)/i;
const CSS_EXTERNAL_URL_RE = /url\(\s*["']?\s*(?!#)/i;
const XMLNS_ATTR_RE =
  /\bxmlns(?::[A-Za-z0-9_-]+)?\s*=\s*(?:"https?:\/\/www\.w3\.org\/[^"]*"|'https?:\/\/www\.w3\.org\/[^']*')/gi;
const ANY_HTTP_RE = /\bhttps?:\/\/|(?<=["'(\s])\/\//i;

function assertSafeSvg(svg: string, cid: string): void {
  const trimmed = svg.trim();
  if (!trimmed || trimmed.includes('\0'))
    throw new Error(`Inline image "${cid}" contains empty or invalid SVG.`);
  if (!/<svg\b/i.test(trimmed) || !/<\/svg\s*>/i.test(trimmed))
    throw new Error(`Inline image "${cid}" must be a complete <svg>...</svg> document.`);
  if (FORBIDDEN_SVG_TAG_RE.test(trimmed))
    throw new Error(`Inline image "${cid}" uses a disallowed SVG element or declaration.`);
  if (EVENT_HANDLER_RE.test(trimmed))
    throw new Error(`Inline image "${cid}" cannot include event handler attributes.`);
  if (FORBIDDEN_SCHEME_RE.test(trimmed))
    throw new Error(`Inline image "${cid}" cannot include script, data, or file URIs.`);
  if (EXTERNAL_URL_RE.test(trimmed) || CSS_EXTERNAL_URL_RE.test(trimmed))
    throw new Error(`Inline image "${cid}" cannot reference external URLs.`);
  const withoutXmlns = trimmed.replaceAll(XMLNS_ATTR_RE, '');
  if (ANY_HTTP_RE.test(withoutXmlns))
    throw new Error(`Inline image "${cid}" cannot contain external network URLs.`);
}

function decodePngBase64(raw: string, cid: string): Buffer {
  const normalized = raw.replace(/\s+/g, '');
  if (!normalized || normalized.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(normalized))
    throw new Error(`Inline image "${cid}" has invalid base64 PNG data.`);
  const bytes = Buffer.from(normalized, 'base64');
  if (bytes.length < PNG_MAGIC.length || !bytes.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC))
    throw new Error(`Inline image "${cid}" is not a valid PNG file.`);
  if (bytes.length > MAX_INLINE_PNG_BYTES)
    throw new Error(`Inline image "${cid}" exceeds the ${MAX_INLINE_PNG_BYTES / 1024} KiB limit.`);
  return bytes;
}

function renderSvgToPng(svg: string, width: number | undefined, cid: string): Buffer {
  assertSafeSvg(svg, cid);
  const targetWidth = width ?? DEFAULT_INLINE_SVG_WIDTH;
  let rendered;
  try {
    const resvg = new Resvg(svg, {
      fitTo: { mode: 'width', value: targetWidth },
      font: {
        loadSystemFonts: true,
        defaultFontFamily: 'DejaVu Sans',
        sansSerifFamily: 'DejaVu Sans',
        monospaceFamily: 'DejaVu Sans Mono',
      },
    });
    rendered = resvg.render();
  } catch {
    throw new Error(`Inline image "${cid}" SVG could not be rendered to PNG.`);
  }
  if (rendered.width < 1 || rendered.height < 1 || rendered.height > MAX_INLINE_SVG_HEIGHT) {
    throw new Error(
      `Inline image "${cid}" rendered height must be between 1 and ${MAX_INLINE_SVG_HEIGHT} pixels.`,
    );
  }
  const png = Buffer.from(rendered.asPng());
  if (png.length > MAX_INLINE_PNG_BYTES)
    throw new Error(
      `Inline image "${cid}" rendered PNG exceeds the ${MAX_INLINE_PNG_BYTES / 1024} KiB limit.`,
    );
  return png;
}

export function renderSafeSvgToPng(svg: string, width?: number, label = 'svg'): Buffer {
  return renderSvgToPng(svg, width, label);
}

export function resolveGmailInlineImages(
  images: readonly GmailInlineImageInput[] | undefined,
): ResolvedInlineImage[] {
  if (!images?.length) return [];
  const resolved: ResolvedInlineImage[] = [];
  let totalBytes = 0;
  for (const image of images) {
    const png =
      image.svg !== undefined
        ? renderSvgToPng(image.svg, image.width, image.cid)
        : decodePngBase64(image.pngBase64 ?? '', image.cid);
    totalBytes += png.length;
    if (totalBytes > MAX_TOTAL_INLINE_PNG_BYTES) {
      throw new Error(
        `Combined inline PNG images exceed the ${MAX_TOTAL_INLINE_PNG_BYTES / 1024} KiB total limit.`,
      );
    }
    resolved.push({ cid: image.cid, png });
  }
  return resolved;
}

export function rewriteCidImages(html: string, urlsByCid: ReadonlyMap<string, string>): string {
  let out = html;
  for (const [cid, url] of urlsByCid) {
    const escapedCid = cid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const attrRe = new RegExp(`(\\bsrc\\s*=\\s*)(["'])cid:${escapedCid}\\2`, 'gi');
    out = out.replace(
      attrRe,
      (_match, prefix: string, quote: string) => `${prefix}${quote}${url}${quote}`,
    );
  }
  return out;
}

export function isPublicHttpsOrigin(origin: string | null | undefined): string | null {
  const trimmed = origin?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.endsWith('.lan') ||
      host.endsWith('.home')
    )
      return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function isSecretEmailTrust(trust: Record<string, unknown> | undefined): boolean {
  if (!trust || typeof trust !== 'object') return false;
  if (trust.confidentiality === 'secret') return true;
  const labels = trust.labels;
  if (labels && typeof labels === 'object' && !Array.isArray(labels)) {
    const conf = (labels as Record<string, unknown>).confidentiality;
    if (conf === 'secret') return true;
  }
  return false;
}

export function ensureEmailInlineImageSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS email_inline_images (
      token TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      chatId TEXT,
      png BLOB NOT NULL,
      createdAt INTEGER NOT NULL,
      expiresAt INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS email_inline_images_expires ON email_inline_images(expiresAt);
  `);
  if (
    !db
      .prepare('PRAGMA table_info(email_inline_images)')
      .all()
      .some((column) => column.name === 'chatId')
  ) {
    db.exec('ALTER TABLE email_inline_images ADD COLUMN chatId TEXT');
  }
}

export function saveEmailInlineImages(
  db: DatabaseSync,
  owner: string,
  chatId: string | null,
  images: readonly ResolvedInlineImage[],
  publicOrigin: string,
  now: number,
): Map<string, string> {
  db.prepare('DELETE FROM email_inline_images WHERE expiresAt <= ?').run(now);
  const urls = new Map<string, string>();
  const insert = db.prepare(
    'INSERT INTO email_inline_images (token, owner, chatId, png, createdAt, expiresAt) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const expiresAt = now + INLINE_IMAGE_TTL_MS;
  for (const image of images) {
    const token = randomBytes(32).toString('hex');
    insert.run(token, owner, chatId, image.png, now, expiresAt);
    urls.set(image.cid, `${publicOrigin}/m/${token}.png`);
  }
  const countRow = db.prepare('SELECT COUNT(*) AS n FROM email_inline_images').get() as {
    n: number;
  };
  if (countRow.n > MAX_STORED_INLINE_IMAGES) {
    const excess = countRow.n - MAX_STORED_INLINE_IMAGES;
    db.prepare(
      'DELETE FROM email_inline_images WHERE token IN (SELECT token FROM email_inline_images ORDER BY createdAt ASC LIMIT ?)',
    ).run(excess);
  }
  return urls;
}

export function readEmailInlineImage(db: DatabaseSync, token: string, now: number): Buffer | null {
  if (!TOKEN_RE.test(token)) return null;
  const row = db
    .prepare('SELECT png, expiresAt FROM email_inline_images WHERE token = ?')
    .get(token) as { png: Uint8Array; expiresAt: number } | undefined;
  if (!row || row.expiresAt <= now) return null;
  return Buffer.from(row.png);
}

export function parseGmailWriteInlineImages(
  toolName: string,
  data: Record<string, unknown>,
): { ok: true; images: ResolvedInlineImage[] } | { ok: false; message: string } {
  if (
    (toolName !== 'gmail_send' && toolName !== 'gmail_create_draft') ||
    !Array.isArray(data.inlineImages) ||
    !data.inlineImages.length
  ) {
    return { ok: true, images: [] };
  }
  try {
    return {
      ok: true,
      images: resolveGmailInlineImages(data.inlineImages as GmailInlineImageInput[]),
    };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : 'Invalid inline image payload.',
    };
  }
}

export function resolveApprovedGmailChange(options: {
  name: string;
  change: Record<string, unknown>;
  emailEdit?: Record<string, unknown>;
  resolvedImages: readonly ResolvedInlineImage[];
  ownAddresses: Iterable<string | null | undefined>;
  publicOrigin?: string;
  botId?: string;
  botName?: string;
}): { approvedChange: Record<string, unknown>; effectiveImages: readonly ResolvedInlineImage[] } {
  const rawApproved =
    options.name === 'gmail_send' && options.emailEdit
      ? {
          ...options.emailEdit,
          ...(options.change.inlineImages && options.emailEdit.isHtml
            ? { inlineImages: options.change.inlineImages }
            : {}),
        }
      : options.change;
  const effectiveImages = rawApproved.isHtml ? options.resolvedImages : [];
  const approvedChange =
    options.name === 'gmail_send' && isOwnOnlyEmail(rawApproved, options.ownAddresses)
      ? withBotroomEmailFooter(rawApproved, {
          botName: options.botName,
          chatUrl: botChatUrl(options.publicOrigin, options.botId),
        })
      : rawApproved;
  return { approvedChange, effectiveImages };
}

export function prepareComposioInlineEmail(options: {
  db: DatabaseSync;
  owner: string;
  chatId?: string | null;
  change: Record<string, unknown>;
  images: readonly ResolvedInlineImage[];
  publicOrigin: string | null | undefined;
  trust: Record<string, unknown> | undefined;
  now: number;
}): Record<string, unknown> {
  if (!options.images.length) return options.change;
  if (isSecretEmailTrust(options.trust)) {
    throw new ApplicationFailure(
      'operation_denied',
      'Inline email images on secret runs require mxr on an online paired computer.',
      'not_accepted',
      'inline_images_unavailable',
    );
  }
  const publicOrigin = isPublicHttpsOrigin(options.publicOrigin);
  if (!publicOrigin) {
    throw new ApplicationFailure(
      'operation_denied',
      'Inline email images require either mxr on an online paired computer or a public HTTPS BOTROOM_PUBLIC_ORIGIN.',
      'not_accepted',
      'inline_images_unavailable',
    );
  }
  const urlsByCid = saveEmailInlineImages(
    options.db,
    options.owner,
    options.chatId ?? null,
    options.images,
    publicOrigin,
    options.now,
  );
  return {
    ...options.change,
    body: rewriteCidImages(String(options.change.body ?? ''), urlsByCid),
  };
}
