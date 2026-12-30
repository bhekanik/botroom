export type ServerAddress = { ok: true; origin: string } | { ok: false; message: string };

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const refuse = (message: string): ServerAddress => ({ ok: false, message });

export function parseServerAddress(typed: string): ServerAddress {
  const text = typed.trim();
  if (!text) return refuse('Enter your server address.');
  if (!text.includes('://') && text.includes('@'))
    return refuse('That is an email address. Enter the address of your server.');
  let url: URL;
  try {
    url = new URL(text.includes('://') ? text : `https://${text}`);
  } catch {
    return refuse('That is not a server address. It looks like https://botroom.example.com.');
  }
  if (url.protocol === 'http:' && !LOOPBACK.has(url.hostname))
    return refuse('Use an https:// address. Botroom accepts http:// only on this computer.');
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !url.hostname)
    return refuse('That is not a server address. It looks like https://botroom.example.com.');
  return { ok: true, origin: url.origin };
}
