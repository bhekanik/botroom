import type { Passkey } from '@/data';

export function hostOf(origin: string): string {
  try {
    return new URL(origin).host;
  } catch {
    return origin;
  }
}

export function passkeyHelp(passkey: Passkey, several: boolean) {
  const where = !several
    ? null
    : passkey.origin
      ? `Works on ${hostOf(passkey.origin)}`
      : 'Made before addresses were recorded';
  const added = passkey.createdAt ? `Added ${formatDate(passkey.createdAt)}` : null;
  return [where, added].filter(Boolean).join(' · ') || undefined;
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
