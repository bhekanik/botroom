const EMERGENCY_DIGITS = new Set([
  '000',
  '101',
  '105',
  '110',
  '111',
  '112',
  '118',
  '119',
  '123',
  '1471',
  '911',
  '988',
  '999',
]);

const E164 = /^\+[1-9]\d{6,14}$/;
export const WHATSAPP_CHUNK_LIMIT = 4000;

export function normalizeWhatsAppPhone(input: unknown, label = 'Phone number'): string {
  if (typeof input !== 'string')
    throw new Error(`${label} must be a phone number in +country format.`);
  const compact = input.trim().replace(/[\s().-]+/g, '');
  const withPlus = compact.startsWith('00') ? `+${compact.slice(2)}` : compact;
  const digits = withPlus.replace(/^\+/, '');
  if (EMERGENCY_DIGITS.has(digits))
    throw new Error(`${label} cannot be an emergency or short code.`);
  if (!E164.test(withPlus))
    throw new Error(
      `${label} must include the country code in international format, such as +447700900123.`,
    );
  return withPlus;
}

export function phoneDigits(e164: string): string {
  return e164.replace(/^\+/, '');
}

export function toWhatsAppJid(e164: string): string {
  return `${phoneDigits(e164)}@s.whatsapp.net`;
}

export function jidToPhone(jid: string | null | undefined): string | null {
  if (typeof jid !== 'string' || !jid.trim()) return null;
  const trimmed = jid.trim();
  if (trimmed.endsWith('@lid') || trimmed.endsWith('@g.us') || trimmed.endsWith('@newsletter')) {
    return null;
  }
  const user = trimmed.split('@')[0]?.split(':')[0]?.replace(/\D/g, '') ?? '';
  if (!/^[1-9]\d{6,14}$/.test(user)) return null;
  return `+${user}`;
}

export function formatWhatsAppMessage(
  text: string,
  options: { botName?: string | null; chatUrl?: string | null },
): string {
  const body = text.trim();
  const botLabel = options.botName?.trim() || '';
  const prefix = botLabel && !body.startsWith(`[${botLabel}]`) ? `[${botLabel}]\n` : '';
  const chatUrl = options.chatUrl?.trim() || null;
  const hasFooter = /\bOpen\b.*\bin Botroom\b/i.test(body);
  const footer =
    chatUrl && !hasFooter ? `\n\nOpen ${botLabel || 'chat'} in Botroom: ${chatUrl}` : '';
  return `${prefix}${body}${footer}`;
}

export function chunkWhatsAppText(text: string, limit = WHATSAPP_CHUNK_LIMIT): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.length <= limit) return [trimmed];
  const chunks: string[] = [];
  let rest = trimmed;
  while (rest.length > limit) {
    let split = rest.lastIndexOf('\n\n', limit);
    if (split < Math.floor(limit * 0.4)) split = rest.lastIndexOf('\n', limit);
    if (split < Math.floor(limit * 0.4)) split = rest.lastIndexOf(' ', limit);
    if (split < Math.floor(limit * 0.2)) split = limit;
    chunks.push(rest.slice(0, split).trimEnd());
    rest = rest.slice(split).trimStart();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

export type BotAddressCandidate = {
  id: string;
  names: readonly string[];
};

export function resolveBotAddressing(
  rawText: string,
  bots: readonly BotAddressCandidate[],
): { botId: string; text: string } | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  const entries = bots
    .flatMap((bot) =>
      bot.names
        .map((name) => name.trim())
        .filter(Boolean)
        .map((name) => ({ id: bot.id, name, lower: name.toLowerCase() })),
    )
    .sort((a, b) => b.name.length - a.name.length);
  const lower = trimmed.toLowerCase();

  for (const entry of entries) {
    if (lower.startsWith(`@${entry.lower}`)) {
      const boundary = trimmed.slice(1 + entry.name.length);
      if (!boundary || /^[\s,:;-]/.test(boundary)) {
        const cleaned = boundary.replace(/^[\s,:;-]+/, '').trim();
        return { botId: entry.id, text: cleaned || trimmed };
      }
    }
    if (lower.startsWith(`${entry.lower}:`)) {
      const cleaned = trimmed.slice(entry.name.length + 1).trim();
      return { botId: entry.id, text: cleaned || trimmed };
    }
  }
  return null;
}
