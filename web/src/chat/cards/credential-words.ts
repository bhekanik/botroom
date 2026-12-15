import { FIRECRAWL_SECRET, type CredentialRequest } from '@/data';

const LIST = new Intl.ListFormat('en', { type: 'conjunction' });

export function credentialHome(name: string) {
  return name === FIRECRAWL_SECRET ? 'job-search' : 'secrets';
}

export function autocompleteFor(field: { name: string; secret: boolean }, oneTime = false): string {
  if (oneTime || /\b(?:code|otp|totp|mfa|pin|passcode)\b/i.test(field.name)) return 'one-time-code';
  if (field.secret) return 'current-password';
  return /user|email|login|account/i.test(field.name) ? 'username' : 'off';
}

function describeUse(use: CredentialRequest['use']): string {
  const parts = [...use.hosts, ...use.commands.map((c) => `${c} on your computer`)];
  return LIST.format(parts);
}

export function howToLink(url: string): { href: string; host: string } | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password
      ? { href: parsed.href, host: parsed.host }
      : null;
  } catch {
    return null;
  }
}

export function storageLine(
  request: Pick<CredentialRequest, 'kind' | 'use' | 'retention'>,
  botName: string,
) {
  const used = describeUse(request.use);
  if (request.retention === 'one_time') {
    return {
      stored: `Used once and cleared immediately. Not saved to your vault or chat. Only ${botName} can use it${used ? ` for ${used}` : ''} and never sees it.`,
      stays: false,
    };
  }
  const scope =
    request.kind === 'grant'
      ? `Already in your vault, and ${botName} could use it${used ? ` for ${used}` : ''} without seeing it. Anything else asks you first.`
      : `Stored encrypted in your vault, not in the chat. Only ${botName} can use it${used ? `, for ${used},` : ''} and never sees it. Anything else asks you first.`;
  return { stored: scope, stays: request.retention === 'until_removed' };
}

export function keyedSteps(steps: readonly string[]): { key: string; step: string }[] {
  const seen = new Map<string, number>();
  return steps.map((step) => {
    const nth = (seen.get(step) ?? 0) + 1;
    seen.set(step, nth);
    return { key: `${nth}:${step}`, step };
  });
}
