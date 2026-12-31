import { BRIEF_BYTES } from './brief-email.ts';
function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function botChatUrl(
  origin: string | null | undefined,
  botId?: string | null,
): string | null {
  const trimmed = origin?.trim();
  if (!trimmed || !botId?.trim()) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return `${parsed.origin}/b/${encodeURIComponent(botId.trim())}`;
  } catch {
    return null;
  }
}

function recipientAddresses(change: Record<string, unknown>): string[] {
  const list = (field: unknown) =>
    Array.isArray(field)
      ? field
          .filter((item): item is string => typeof item === 'string')
          .map((s) => s.trim().toLowerCase())
      : [];
  return [...list(change.to), ...list(change.cc), ...list(change.bcc)].filter(Boolean);
}

export function isOwnOnlyEmail(
  change: Record<string, unknown>,
  ownAddresses: Iterable<string | null | undefined>,
): boolean {
  const recipients = recipientAddresses(change);
  if (!recipients.length) return false;
  const own = new Set<string>();
  for (const addr of ownAddresses) {
    if (typeof addr === 'string' && addr.trim()) own.add(addr.trim().toLowerCase());
  }
  if (!own.size) return false;
  return recipients.every((addr) => own.has(addr));
}

export function withBotroomEmailFooter(
  change: Record<string, unknown>,
  options: { botName?: string | null; chatUrl?: string | null },
): Record<string, unknown> {
  const body = typeof change.body === 'string' ? change.body : '';
  const brief = body.startsWith('<!doctype html>') && body.includes('<div class="brief"');
  if (!body || (brief ? body.includes('class="botroom-footer"') : /\bvia\s+botroom\b/i.test(body)))
    return change;
  const botLabel = options.botName?.trim() || 'Botroom';
  const chatUrl = options.chatUrl?.trim() || null;
  if (change.isHtml) {
    const safeBot = escapeHtml(botLabel);
    const link = chatUrl
      ? ` &middot; <a href="${escapeHtml(chatUrl)}" style="color:#1a5fb4;text-decoration:underline;">Open ${safeBot} in Botroom</a>`
      : '';
    const footer = `<div class="botroom-footer" style="max-width:600px;margin:16px auto 0;padding:12px 16px 0;border-top:1px solid #e2e2de;color:#52525B;font-size:12px;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;">Sent by ${safeBot} via Botroom${link}</div>`;
    let nextBody = /<\/body>/i.test(body)
      ? body.replace(/<\/body>/i, () => `${footer}</body>`)
      : `${body}\n${footer}`;
    if (brief && Buffer.byteLength(nextBody) >= BRIEF_BYTES) {
      const compact = `<div class="botroom-footer" style="max-width:600px;margin:16px auto;color:#52525B;">Sent via Botroom</div>`;
      nextBody = body.replace(/<\/body>/i, () => `${compact}</body>`);
    }
    return { ...change, body: nextBody };
  }
  const footerLines = [
    '',
    '---',
    `Sent by ${botLabel} via Botroom`,
    ...(chatUrl ? [`Open ${botLabel} in Botroom: ${chatUrl}`] : []),
  ];
  return { ...change, body: `${body.trimEnd()}\n${footerLines.join('\n')}` };
}
