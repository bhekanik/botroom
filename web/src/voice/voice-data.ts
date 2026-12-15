import type { Voice } from '../../../contracts/generated/client.generated.mjs';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { readVoice } from '@/data';

export const PROVIDER_STATES = ['ready', 'not-set-up', 'offline', 'coming-soon'] as const;
export type ProviderState = (typeof PROVIDER_STATES)[number];
export type VoiceSettings = Voice;
export function providerState(value: string): ProviderState {
  return PROVIDER_STATES.find((state) => state === value) ?? 'not-set-up';
}
export function privacyStatus(value: string): 'dpa' | 'no-processor' | 'no-public-dpa' {
  return value === 'dpa' || value === 'no-processor' ? value : 'no-public-dpa';
}
export const voiceKey = ['settings', 'voice'] as const;
export const DEFAULT_MAX_RECORDING_SECONDS = 120;

export const voiceQuery = queryOptions({
  queryKey: voiceKey,
  queryFn: ({ signal }) => readVoice(signal),
  retry: false,
  staleTime: 30_000,
});
export function useVoiceSettings() {
  return useQuery(voiceQuery);
}

const BROWSER_VOICE = 'botroom.voice.browser';
export function savedBrowserVoice(): string | null {
  try {
    return localStorage.getItem(BROWSER_VOICE);
  } catch {
    return null;
  }
}
export function saveBrowserVoice(name: string | null) {
  try {
    if (name) localStorage.setItem(BROWSER_VOICE, name);
    else localStorage.removeItem(BROWSER_VOICE);
  } catch {}
}

export type VoiceProvider = VoiceSettings['providers'][number];

export function keyStatus(
  settings: VoiceSettings | undefined,
  credential: string,
): Voice['keys'][string] {
  const status =
    settings && Object.hasOwn(settings.keys, credential) ? settings.keys[credential] : undefined;
  return status ?? { connected: false, readable: false, last4: null, usingHouseholdKey: false };
}

export function sttProviderLabel(settings: VoiceSettings | undefined): string | null {
  const id =
    settings?.ready?.stt?.provider ??
    (typeof settings?.sttEngine === 'string' ? settings.sttEngine : null);
  if (!id) return null;
  return settings?.providers.find((p) => p.id === id)?.label ?? id;
}

export function dictationProblem(
  settings: VoiceSettings | undefined,
  what: 'Dictation' | 'Voice mode',
): string | null {
  const stt = settings?.ready?.stt;
  if (stt) {
    if (stt.ok) return null;
    const label =
      settings?.providers.find((p) => p.id === stt.provider)?.label ??
      'Your speech-to-text provider';
    return `${what} needs ${label} set up. ${stt.reason ?? ''} Open Settings → Tools → Voice.`.replace(
      /\s+/g,
      ' ',
    );
  }
  const key = keyStatus(settings, 'groq');
  if (!settings || (key.connected && key.readable)) return null;
  return key.connected
    ? 'Your saved Groq key can’t be read. Replace it in Settings → Tools → Voice.'
    : `${what} needs a Groq key. Add yours in Settings → Tools → Voice.`;
}
