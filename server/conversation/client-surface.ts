export const CLIENT_SURFACES = ['iphone', 'ipad', 'mac', 'mobile-web', 'desktop-web'] as const;

export type ClientSurface = (typeof CLIENT_SURFACES)[number];

const SURFACE_SET = new Set<string>(CLIENT_SURFACES);

export function parseClientSurface(value: unknown): ClientSurface | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  return SURFACE_SET.has(normalized) ? (normalized as ClientSurface) : null;
}

export function isMobileSurface(surface: ClientSurface | null | undefined): boolean {
  return surface === 'iphone' || surface === 'mobile-web';
}
