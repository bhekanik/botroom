export type Destination = 'here' | 'browser' | 'link' | 'nowhere';

const IN_THE_BROWSER = new Set(['https:', 'http:', 'mailto:']);

export function destinationOf(raw: string, server: string | null): Destination {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'nowhere';
  }
  if (server !== null && url.origin === server) return 'here';
  if (url.protocol === 'botroom:') return 'link';
  return IN_THE_BROWSER.has(url.protocol) ? 'browser' : 'nowhere';
}
