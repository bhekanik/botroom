export type AppHandoff = { challenge: string; state: string };

export const APP_SIGN_IN_PATH = '/app-sign-in';

export function appHandoff(search: string): AppHandoff | null {
  const params = new URLSearchParams(search);
  const challenge = params.get('challenge') ?? '';
  const state = params.get('state') ?? '';
  if (!/^[A-Za-z0-9_-]{43}$/.test(challenge)) return null;
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(state)) return null;
  return { challenge, state };
}

export function appCallback(state: string, code?: string): string {
  const params = new URLSearchParams(code ? { code, state } : { state });
  return `botroom://signed-in?${params.toString()}`;
}

export function forTheApp(next: string | null): boolean {
  return next !== null && next.startsWith(APP_SIGN_IN_PATH + '?');
}

const SHEET_SIGN_IN = 'botroom.app-sign-in';

export function rememberAppSignIn(next: string | null): void {
  if (next === null || !forTheApp(next)) return;
  const state = new URLSearchParams(next.slice(APP_SIGN_IN_PATH.length)).get('state');
  if (!state) return;
  try {
    sessionStorage.setItem(SHEET_SIGN_IN, state);
  } catch {}
}

export function signedInHere(state: string): boolean {
  try {
    return sessionStorage.getItem(SHEET_SIGN_IN) === state;
  } catch {
    return false;
  }
}

export function forgetAppSignIn(): void {
  try {
    sessionStorage.removeItem(SHEET_SIGN_IN);
  } catch {}
}
