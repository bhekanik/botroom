type UnknownRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is UnknownRecord =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const str = (value: unknown, max?: number): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return max && trimmed.length > max ? `${trimmed.slice(0, max - 1).trimEnd()}…` : trimmed;
};

const MAX_BODY_CHARS = 16_000;
const MAX_LINKS = 20;

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&pound;/gi, '£')
    .replace(/&euro;/gi, '€')
    .replace(/&#8203;/gi, '')
    .replace(/&#(\d+);/g, (_m, n: string) => {
      const code = Number(n);
      return Number.isSafeInteger(code) && code > 0 && code < 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    });
}

function htmlToText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
      .replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(?:br|\/p|\/div|\/tr|\/li|\/h[1-6])\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t\r]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function looksLikeHtml(value: string): boolean {
  return /<(?:html|body|div|table|tr|td|p|style|head|a\s+href)\b/i.test(value);
}

function extractLinks(sources: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (rawUrl: string) => {
    const cleaned = decodeHtmlEntities(rawUrl)
      .replace(/[)>.,;:'"]+$/, '')
      .trim();
    if (!cleaned || cleaned.length > 500) return;
    if (!/^(?:https?:\/\/|mailto:|tel:)/i.test(cleaned)) return;
    if (/\.(?:png|jpe?g|gif|svg|ico|css|woff2?)(?:[?#]|$)/i.test(cleaned)) return;
    if (seen.has(cleaned)) return;
    seen.add(cleaned);
    out.push(cleaned);
  };
  for (const source of sources) {
    if (!source) continue;
    for (const match of source.matchAll(/href=["']([^"']+)["']/gi)) {
      if (match[1]) push(match[1]);
      if (out.length >= MAX_LINKS) return out;
    }
    for (const match of source.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
      push(match[0]);
      if (out.length >= MAX_LINKS) return out;
    }
  }
  return out;
}

function decodeBase64Url(data: string): string {
  try {
    const normalized = data.replace(/-/g, '+').replace(/_/g, '/');
    return Buffer.from(normalized, 'base64').toString('utf8');
  } catch {
    return '';
  }
}

function headerValue(payload: unknown, name: string): string | undefined {
  if (!isRecord(payload) || !Array.isArray(payload.headers)) return undefined;
  const needle = name.toLowerCase();
  for (const row of payload.headers) {
    if (!isRecord(row)) continue;
    if (typeof row.name === 'string' && row.name.toLowerCase() === needle) {
      return str(row.value, 500);
    }
  }
  return undefined;
}

function collectParts(payload: unknown, plain: string[], html: string[], depth = 0): void {
  if (!isRecord(payload) || depth > 6) return;
  const mime = typeof payload.mimeType === 'string' ? payload.mimeType.toLowerCase() : '';
  if (isRecord(payload.body) && typeof payload.body.data === 'string' && payload.body.data) {
    if (mime === 'text/plain') plain.push(decodeBase64Url(payload.body.data));
    else if (mime === 'text/html') html.push(decodeBase64Url(payload.body.data));
  }
  if (Array.isArray(payload.parts)) {
    for (const part of payload.parts) collectParts(part, plain, html, depth + 1);
  }
}

export function compactGmailMessage(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  if (isRecord(raw.data) && !('messageText' in raw) && !('payload' in raw)) {
    const inner = compactGmailMessage(raw.data);
    return inner === raw.data ? raw : { ...raw, data: inner };
  }
  const looksLikeGmail =
    'messageText' in raw ||
    'payload' in raw ||
    'attachmentList' in raw ||
    'messageTimestamp' in raw ||
    'sender' in raw;
  if (!looksLikeGmail) return raw;

  const out: UnknownRecord = {};
  const messageId = str(raw.messageId, 128) ?? str(raw.id, 128);
  if (messageId) out.messageId = messageId;
  const threadId = str(raw.threadId, 128);
  if (threadId) out.threadId = threadId;
  const subject = str(raw.subject, 500) ?? headerValue(raw.payload, 'Subject');
  if (subject) out.subject = subject;
  const from = str(raw.sender, 500) ?? str(raw.from, 500) ?? headerValue(raw.payload, 'From');
  if (from) out.from = from;
  const to = str(raw.to, 500) ?? headerValue(raw.payload, 'To');
  if (to) out.to = to;
  const cc = str(raw.cc, 500) ?? headerValue(raw.payload, 'Cc');
  if (cc) out.cc = cc;
  const date = str(raw.messageTimestamp, 100) ?? headerValue(raw.payload, 'Date');
  if (date) out.date = date;
  if (Array.isArray(raw.labelIds)) {
    const labels = raw.labelIds.filter((item): item is string => typeof item === 'string');
    if (labels.length) out.labelIds = labels;
  }

  const plainParts: string[] = [];
  const htmlParts: string[] = [];
  collectParts(raw.payload, plainParts, htmlParts);

  const rawMessageText = typeof raw.messageText === 'string' ? raw.messageText : '';
  const previewBody =
    isRecord(raw.preview) && typeof raw.preview.body === 'string' ? raw.preview.body : '';

  let cleanBody = '';
  if (rawMessageText && !looksLikeHtml(rawMessageText)) {
    cleanBody = decodeHtmlEntities(rawMessageText).replace(/\r\n/g, '\n').trim();
  } else if (plainParts.length) {
    cleanBody = plainParts.join('\n\n').replace(/\r\n/g, '\n').trim();
  } else if (rawMessageText) {
    cleanBody = htmlToText(rawMessageText);
  } else if (htmlParts.length) {
    cleanBody = htmlToText(htmlParts.join('\n'));
  } else if (previewBody) {
    cleanBody = looksLikeHtml(previewBody) ? htmlToText(previewBody) : previewBody.trim();
  }
  if (cleanBody) {
    out.messageText =
      cleanBody.length > MAX_BODY_CHARS
        ? `${cleanBody.slice(0, MAX_BODY_CHARS - 1).trimEnd()}…`
        : cleanBody;
  }

  const links = extractLinks([rawMessageText, ...htmlParts, ...plainParts]);
  if (links.length) out.links = links;

  if (Array.isArray(raw.attachmentList) && raw.attachmentList.length) {
    const attachments = raw.attachmentList
      .slice(0, 20)
      .filter(isRecord)
      .map((item) => {
        const entry: UnknownRecord = {};
        const filename = str(item.filename, 200);
        const mimeType = str(item.mimeType, 100);
        if (filename) entry.filename = filename;
        if (mimeType) entry.mimeType = mimeType;
        return entry;
      })
      .filter((entry) => Object.keys(entry).length > 0);
    if (attachments.length) out.attachments = attachments;
  }

  return out;
}
