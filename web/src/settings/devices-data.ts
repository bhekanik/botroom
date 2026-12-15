export type SignedInDevice = {
  id: string;
  current: boolean;
  label: string;
  createdAt: number;
  lastActiveAt: number;
  push: boolean;
};

const DAY = 86_400_000;

function calendarDays(from: number, to: number): number {
  const start = new Date(from);
  const end = new Date(to);
  const startDay = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
  const endDay = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate());
  return Math.max(0, Math.round((endDay - startDay) / DAY));
}

export function activeWords(lastActiveAt: number, now: number): string {
  const days = calendarDays(lastActiveAt, now);
  if (days === 0) return 'Active today';
  if (days === 1) return 'Active yesterday';
  return `Active ${days} days ago`;
}

export function deviceHelp(device: SignedInDevice, now: number): string {
  return [
    device.current ? 'This device' : activeWords(device.lastActiveAt, now),
    device.push ? 'Gets notifications' : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function orderDevices(devices: readonly SignedInDevice[]): SignedInDevice[] {
  return [...devices].sort(
    (a, b) => Number(b.current) - Number(a.current) || b.lastActiveAt - a.lastActiveAt,
  );
}

export const DEVICES_HELP =
  'Each place you’re signed in. Sign out one you no longer use or have lost.';
export const signOutTitle = (label: string) => `Sign out ${label}?`;
export const SIGN_OUT_BODY =
  'It stops getting notifications and must sign in again to use Botroom.';
export const ALREADY_SIGNED_OUT = 'That device was already signed out.';
