const BASE = 'http://botroom.invalid';

export function safeNext(value: string): string {
  if (value.length > 2048) return '/';
  if (
    !value.startsWith('/') ||
    value.startsWith('//') ||
    value.includes('\\') ||
    /[\u0000-\u001f\u007f]/.test(value)
  )
    return '/';
  let url: URL;
  try {
    url = new URL(value, BASE);
  } catch {
    return '/';
  }
  if (url.origin !== BASE) return '/';
  if (url.pathname.startsWith('//') || /^\/sign-in\/*$/.test(url.pathname)) return '/';
  return url.pathname + url.search;
}

export function signInHref(path: string): string {
  return `/sign-in?next=${encodeURIComponent(safeNext(path))}`;
}

export function signInSearch(input: Record<string, unknown>): { next?: string } {
  return typeof input.next === 'string' ? { next: safeNext(input.next) } : {};
}
