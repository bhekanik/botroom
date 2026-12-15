import { HOUSEHOLD_OWNER, WORKSPACE_OWNER } from '../access/index.ts';
import { CREDENTIALS, FALLS_BACK, TOKEN_CREDENTIALS } from '../vault/index.ts';
import { CHECKS, googleToken, parseServiceAccount } from './speech-adapters.ts';
import { VoiceError } from './speech-errors.ts';
import { ALL_PROVIDERS, credentialLabel } from './speech-registry.ts';
import type { ProviderSpec } from './speech-registry.ts';
import type { Voice } from './voice.ts';

export type KeyStatusView = {
  connected: boolean;
  readable: boolean;
  last4: string | null;
  householdCanUse?: boolean;
  usingHouseholdKey?: true;
};
const KEY_SHAPE: Readonly<Record<string, RegExp>> = {
  groq: /^gsk_[A-Za-z0-9_.-]{16,300}$/,
  openai: /^sk-[A-Za-z0-9_.-]{16,300}$/,
  cartesia: /^sk_car_[A-Za-z0-9_.-]{8,300}$/,
  xai: /^xai-[A-Za-z0-9_.-]{16,300}$/,
};
const ANY_KEY = /^[A-Za-z0-9_.-]{20,300}$/;

export function keyStatus(voice: Voice, account: string, credential: string): KeyStatusView {
  const s = voice.keys.status(account, credential);
  const shared =
    account === WORKSPACE_OWNER && FALLS_BACK.has(credential)
      ? { householdCanUse: voice.credentials.shared(credential) }
      : {};
  if (s.connected) return { connected: true, readable: s.readable, last4: s.last4, ...shared };
  const held = voice.credentials.forAccount(account, credential);
  if (held.owner !== HOUSEHOLD_OWNER)
    return { connected: false, readable: false, last4: null, ...shared };
  let readable = true;
  try {
    held.credential!.get();
  } catch {
    readable = false;
  }
  return { connected: false, readable, last4: null, usingHouseholdKey: true };
}

export function optionalKey(voice: Voice, account: string, spec: ProviderSpec): string | null {
  return spec.credential && voice.keys.keyId(account, spec.credential)
    ? voice.keys.get(account, spec.credential)
    : null;
}

export function requireStorage(voice: Voice): void {
  if (!voice.keys.available)
    throw new VoiceError(
      'Key storage needs the server secret (BETTER_AUTH_SECRET). Ask whoever runs Botroom.',
      { status: 409, code: 'no_storage' },
    );
}

export function checkToken(voice: Voice, token: string): void {
  if (typeof token !== 'string' || !/^[\x21-\x7E]{1,300}$/.test(token))
    throw new VoiceError('That token has characters a bearer token can’t have.');
}

export function checkKey(voice: Voice, credential: string, key: string): string {
  const name = credentialLabel(credential);
  if (typeof key !== 'string') throw new VoiceError(`Paste your ${name}.`);
  const value = key.trim();
  if (credential === 'google-cloud') {
    if (value.length > 12_000)
      throw new VoiceError('That file is too large to be a service-account key.');
    parseServiceAccount(value);
    return value;
  }
  if (TOKEN_CREDENTIALS.has(credential)) {
    voice.checkToken(value);
    return value;
  }
  const shape = KEY_SHAPE[credential] ?? ANY_KEY;
  if (!shape.test(value)) {
    const prefix =
      (
        {
          groq: ' It starts with gsk_.',
          openai: ' It starts with sk-.',
          cartesia: ' It starts with sk_car_.',
          xai: ' It starts with xai-.',
        } as Record<string, string | undefined>
      )[credential] ?? '';
    throw new VoiceError(
      `That doesn’t look like ${/^[AEIOU]/.test(name) ? 'an' : 'a'} ${name}.${prefix}`,
    );
  }
  return value;
}

export function credentialOwner(voice: Voice, credential: string): ProviderSpec | null {
  return typeof credential === 'string'
    ? (ALL_PROVIDERS.find((spec) => spec.credential === credential) ?? null)
    : null;
}

export async function addKey(voice: Voice, account: string, credential: string, key: string) {
  const owner = voice.credentialOwner(credential);
  if (!owner) throw new VoiceError('Unknown speech provider.');
  voice.requireStorage();
  const value = voice.checkKey(credential, key);
  if (credential === 'google-cloud') {
    try {
      await googleToken(voice.context(account, owner, { key: value, keyId: null, config: {} }));
    } catch (error) {
      if ((error as { code?: unknown }).code === 'bad_key')
        throw new VoiceError(
          'Google didn’t accept that service-account key. Check it and try again.',
          { code: 'bad_key' },
        );
      throw new VoiceError(
        'Couldn’t reach Google to check the key. Nothing was saved. Try again.',
        { status: 502, code: 'provider_unreachable' },
      );
    }
  } else if (CHECKS[credential]) {
    let response: Response;
    try {
      response = await CHECKS[credential](
        voice.context(account, owner, { key: value, keyId: null, config: {} }),
      );
    } catch {
      throw new VoiceError(
        `Couldn’t reach ${owner.label.split(' ')[0]} to check the key. Nothing was saved. Try again.`,
        { status: 502, code: 'provider_unreachable' },
      );
    }
    await response.body?.cancel().catch(() => {});
    if (response.status === 401 || (credential !== 'deepgram' && response.status === 403))
      throw new VoiceError(
        `${owner.label.split(' ')[0]} didn’t accept that key. Check it and try again.`,
        { code: 'bad_key' },
      );
    if (!response.ok && response.status !== 403)
      throw new VoiceError(
        `Couldn’t check the key with ${owner.label.split(' ')[0]}. Nothing was saved. Try again.`,
        { status: 502, code: 'provider_unreachable' },
      );
  }
  voice.keys.set(account, credential, value);
  voice.forget(account);
  voice.tokens.clear();
  return voice.view(account);
}

export function removeKey(voice: Voice, account: string, credential: string) {
  if (!voice.credentialOwner(credential)) throw new VoiceError('Unknown speech provider.');
  voice.keys.remove(account, credential);
  voice.forget(account);
  voice.tokens.clear();
  voice.repairDefaults(account);
  return voice.view(account);
}

export function forget(voice: Voice, account: string): void {
  for (const [hash, entry] of voice.cache)
    if (entry.account === account) {
      voice.cacheBytes -= entry.bytes.length;
      voice.cache.delete(hash);
    }
}

export function hasKeys(voice: Voice, account: string): boolean {
  return CREDENTIALS.some(
    (credential) =>
      !TOKEN_CREDENTIALS.has(credential) &&
      !!voice.credentials.forAccount(account, credential).credential,
  );
}
