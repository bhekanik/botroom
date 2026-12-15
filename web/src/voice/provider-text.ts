import type { Tone } from '@/forms';
import { providerState, type ProviderState, type VoiceProvider } from './voice-data';

export const STATE_LABEL: Record<ProviderState, string> = {
  ready: 'Ready',
  'not-set-up': 'Not set up',
  offline: 'Offline',
  'coming-soon': 'Coming soon',
};
export const STATE_TONE: Record<ProviderState, Tone> = {
  ready: 'online',
  'not-set-up': 'off',
  offline: 'attention',
  'coming-soon': 'off',
};

export const PRIVACY_LABEL: Record<'dpa' | 'no-processor' | 'no-public-dpa', string> = {
  dpa: 'Data processing terms published',
  'no-processor': 'No outside processor',
  'no-public-dpa': 'No public data processing terms',
};

export function rowStatus(provider: VoiceProvider): string {
  if (provider.isDefault)
    return provider.state === 'ready'
      ? 'Default'
      : `Default · ${STATE_LABEL[providerState(provider.state)]}`;
  if (provider.isFallback) return 'Fallback';
  return STATE_LABEL[providerState(provider.state)];
}
