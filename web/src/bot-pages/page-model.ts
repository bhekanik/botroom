import type { PageList } from '../../../contracts/generated/client.generated.mjs';

export const VISIBILITIES = ['owner', 'household', 'network'] as const;
export type Visibility = (typeof VISIBILITIES)[number];

export const WHO: Record<Visibility, { label: string; short: string; help: string }> = {
  owner: { label: 'Only you', short: 'Only you', help: 'After you sign in' },
  household: { label: 'Your household', short: 'Household', help: 'Any account in this workspace' },
  network: {
    label: 'Anyone on this network',
    short: 'This network',
    help: 'No sign-in. For a television or a guest’s phone',
  },
};
export const NETWORK_OFF_REASON = 'Not available on the public address';

export const DAYS_CHOICES = ['7', '30', '90'] as const;
export type ExpiryDays = (typeof DAYS_CHOICES)[number];

type WirePage = PageList['pages'][number];
export type Page = WirePage & {
  visibility: Visibility;
  url: string;
  status: 'live' | 'expired' | 'deleted';
};
export function pageView(page: WirePage): Page {
  const visibility = VISIBILITIES.find((value) => value === page.visibility) ?? 'owner';
  const status =
    page.removedReason === 'expired' || page.removedReason === 'deleted'
      ? page.removedReason
      : 'live';
  return { ...page, visibility, url: page.link, status };
}

export function openableUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
  } catch {
    return null;
  }
}

const DAY = 86_400_000;
const localDay = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const dayFormat = (at: number, zone?: string | null) => {
  if (!zone) return localDay.format(at);
  try {
    return new Intl.DateTimeFormat(undefined, {
      day: 'numeric',
      month: 'short',
      timeZone: zone,
    }).format(at);
  } catch {
    return localDay.format(at);
  }
};

export function expiryText(
  page: { keep: boolean; expiresAt: number | null; status: 'live' | 'expired' | 'deleted' },
  now = Date.now(),
  zone?: string | null,
): string {
  if (page.status === 'expired')
    return page.expiresAt === null ? 'Expired' : `Expired ${dayFormat(page.expiresAt, zone)}`;
  if (page.keep || page.expiresAt === null) return 'Kept';
  const left = page.expiresAt - now;
  if (left <= 0) return 'Expires today';
  const days = Math.ceil(left / DAY);
  if (days <= 1) return 'Expires tomorrow';
  if (days < 7) return `Expires in ${days} days`;
  return `Expires ${dayFormat(page.expiresAt, zone)}`;
}

export function pageLine(page: Page, now = Date.now(), zone?: string | null): string {
  return page.status === 'expired'
    ? expiryText(page, now, zone)
    : `${WHO[page.visibility].short} · ${expiryText(page, now, zone)}`;
}
