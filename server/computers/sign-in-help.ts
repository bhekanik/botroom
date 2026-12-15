import { NEEDS_HUMAN_LOGIN } from './needs-human.ts';
import { declares } from './secret-use-review.ts';

export type SavedLogins = {
  listFor(account: string, botId: string): { use?: { hosts?: readonly string[] } | null }[];
};
export type SignInCredentialRequest = {
  name: string;
  label: string;
  purpose: string;
  fields: { name: string; label: string; secret?: boolean; hint: string }[];
  use: { hosts: string[] };
};
export type SignInHelp = { note: string; credentialRequest: SignInCredentialRequest };

const PASSWORD_FORM = /<form\b[^>]*>[\s\S]*?<input\b[^>]*\btype\s*=\s*["']?password\b/i;
const URL_HOST = /\bhttps?:\/\/([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?=[:/?#\s'"]|$)/gi;
const MFA_TEXT =
  /\b(?:time[- ]based\s+otp|authenticator\s+app|verification\s+code|one[- ]time\s+(?:code|password|passcode)|two[- ]factor|2fa|mfa\s+otp|enter\s+(?:the\s+)?(?:6[- ]digit\s+)?code|security\s+code)\b/i;
const MFA_CONTROL_HINT = /\b(?:otp|totp|mfa|2fa|code|pin|passcode|token|verify)\b/i;

function canonicalHost(host: string): string | null {
  const value = host.toLowerCase().replace(/\.$/, '');
  return value.includes('.') ? value : null;
}

export function hostOfUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
      ? canonicalHost(parsed.hostname)
      : null;
  } catch {
    return null;
  }
}

export function browseLoginHost(result: Record<string, unknown> | null | undefined) {
  return result?.needs === NEEDS_HUMAN_LOGIN ? hostOfUrl(result.url) : null;
}

export function commandLoginHost(command: unknown, output: unknown): string | null {
  if (typeof command !== 'string' || typeof output !== 'string' || !PASSWORD_FORM.test(output))
    return null;
  const hosts = new Set(
    [...command.matchAll(URL_HOST)].flatMap((match) => {
      const host = canonicalHost(match[1]!);
      return host ? [host] : [];
    }),
  );
  return hosts.size === 1 ? [...hosts][0]! : null;
}

export function hasSavedLogin(
  vault: SavedLogins,
  account: string,
  botId: string,
  host: string,
): boolean {
  return vault.listFor(account, botId).some((secret) => declares(secret.use?.hosts ?? [], host));
}

export function detectMfaPrompt(page: {
  url?: string | null;
  title?: string | null;
  text?: string | null;
  controls?: { tag: string; role?: string | null; text?: string; name?: string | null }[];
}): boolean {
  const combined = [page.title ?? '', page.text ?? ''].join('\n');
  if (!MFA_TEXT.test(combined)) return false;
  if (!page.controls || page.controls.length === 0) return true;
  return page.controls.some(
    (c) =>
      c.tag === 'input' &&
      c.role !== 'hidden' &&
      c.role !== 'checkbox' &&
      c.role !== 'radio' &&
      (MFA_CONTROL_HINT.test(c.name ?? '') ||
        MFA_CONTROL_HINT.test(c.text ?? '') ||
        c.role === 'text' ||
        c.role === 'tel' ||
        c.role === 'number' ||
        c.role === 'password' ||
        c.role === null),
  );
}

export function mfaHelp(
  host: string,
  { surface = null, jobId = null }: { surface?: string | null; jobId?: string | null } = {},
) {
  const stem = host
    .replace(/^www\./, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  const name = `${/^[a-z]/.test(stem) ? stem : `site_${stem}`}_mfa_code`;
  const mobile = surface === 'iphone' || surface === 'mobile-web';
  const armNote = jobId
    ? ` Arm autoFill with jobId "${jobId}", host "${host}", and the visible code input + Verify button steps so Botroom fills and submits the code automatically in seconds before it expires.`
    : '';
  const mobileNote = mobile
    ? ' The person is on a phone screen: use this one-time secure card instead of cloud_request_takeover.'
    : '';
  return {
    note: `This page on ${host} asks for a one-time MFA or verification code. Call request_credential with retention: "one_time" and oneTimeCredentialRequest from this result (never saved to the vault).${armNote}${mobileNote} End your turn and wait for Botroom to submit it.`,
    oneTimeCredentialRequest: {
      name,
      label: `${host} verification code`.slice(0, 80),
      purpose:
        `I will enter this one-time verification code on ${host} to finish signing in.`.slice(
          0,
          300,
        ),
      retention: 'one_time' as const,
      fields: [
        {
          name: 'code',
          label: 'Verification code',
          secret: true,
          hint: '6-digit code from your authenticator app or SMS',
        },
      ],
      use: { hosts: [host] },
    },
  };
}

export function signInHelp(
  host: string,
  { surface = null, jobId = null }: { surface?: string | null; jobId?: string | null } = {},
): SignInHelp {
  const stem = host
    .replace(/^www\./, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36);
  const name = `${/^[a-z]/.test(stem) ? stem : `site_${stem}`}_login`;
  const mobile = surface === 'iphone' || surface === 'mobile-web';
  const armHint = jobId
    ? ` If you can see the input/button selectors on this page, pass autoFill: { jobId: "${jobId}", host: "${host}", steps: [...] } on request_credential so Botroom fills and submits the sign-in form immediately when the person taps Submit (10x faster than filling manually afterward).`
    : '';
  const surfaceHint = mobile
    ? ' The person is on a phone screen, so prefer request_credential with autoFill over cloud_request_takeover whenever form inputs are present.'
    : '';
  return {
    note: `This is a sign-in page for ${host}, and no saved login you may use covers ${host}. Call request_credential now with credentialRequest from this result (change the fields if the page asks for something else), then end your turn.${armHint}${surfaceHint} The person types the login into a secure card in this chat; you never see it. When Botroom says it is saved, sign in with it: secret_fill on your own computer, or {{secret:${name}.password}} in a command. Do not ask for a password in a message and do not guess one.`,
    credentialRequest: {
      name,
      label: `${host} sign-in`.slice(0, 80),
      purpose: `I will sign in to ${host} with these details to finish what you asked.`.slice(
        0,
        300,
      ),
      fields: [
        { name: 'username', label: 'Username or email', hint: `Your ${host} sign-in name` },
        { name: 'password', label: 'Password', secret: true, hint: `Your ${host} password` },
      ],
      use: { hosts: [host] },
    },
  };
}
