import { parseServerAddress } from './server-address.ts';

export type AppLink = { kind: 'path'; path: string } | { kind: 'connect'; server: string };

const decoded = (part: string) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
};

export function parseLink(raw: string): AppLink | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'botroom:') return null;
  const parts = url.pathname.split('/').filter(Boolean).map(decoded);
  if (url.hostname === 'home' && !parts.length) return { kind: 'path', path: '/' };
  if (url.hostname === 'connect' && !parts.length) {
    const servers = url.searchParams.getAll('server');
    const address = servers.length === 1 ? parseServerAddress(servers[0]!) : null;
    return address?.ok ? { kind: 'connect', server: address.origin } : null;
  }
  const [bot, chat] = parts;
  if (url.hostname !== 'chat' || !bot || parts.length > 2 || chat === null) return null;
  const base = `/b/${encodeURIComponent(bot)}`;
  if (chat === undefined) return { kind: 'path', path: base };
  const card = url.searchParams.get('card');
  return {
    kind: 'path',
    path: `${base}/c/${encodeURIComponent(chat)}${card ? `?card=${encodeURIComponent(card)}` : ''}`,
  };
}

export function conversationIn(url: string, server: string | null): string | null {
  const { origin, pathname } = new URL(url);
  return origin === server && /^\/(b\/[^/]+\/c|g(?!\/new$))\/[^/]+$/.test(pathname)
    ? pathname
    : null;
}

export const linkIn = (argv: readonly string[]) =>
  argv.find((argument) => argument.startsWith('botroom:')) ?? null;
