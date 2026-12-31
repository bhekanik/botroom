export type PermissionAsk = {
  permission: string;
  origin: string | null;
  mainWindow: boolean;
  mainFrame: boolean;
  media: readonly string[];
};

const ANY_PAGE = new Set(['clipboard-sanitized-write', 'fullscreen']);

export function allowed(ask: PermissionAsk, origins: readonly (string | null)[]): boolean {
  if (ask.origin === null || !origins.includes(ask.origin)) return false;
  if (ANY_PAGE.has(ask.permission)) return true;
  if (!ask.mainWindow || !ask.mainFrame) return false;
  if (ask.permission === 'notifications') return true;
  return (
    ask.permission === 'media' &&
    ask.media.length > 0 &&
    ask.media.every((device) => device === 'audio')
  );
}

export function originOf(url: string | undefined): string | null {
  try {
    const parsed = new URL(url ?? '');
    return parsed.origin === 'null' ? `${parsed.protocol}//${parsed.host}` : parsed.origin;
  } catch {
    return null;
  }
}
