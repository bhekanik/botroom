import { queryOptions, useQuery } from '@tanstack/react-query';
import type { HomeAssistant } from '../../../../contracts/generated/api-types.generated.ts';
import {
  connectHomeAssistant as connectV1,
  readHomeAssistant,
  removeHomeAssistant as removeV1,
} from '@/data';

export type HomeAssistantSettings = HomeAssistant;
export const homeAssistantKey = ['home-assistant'] as const;

export const loadHomeAssistant = (signal?: AbortSignal) => readHomeAssistant(signal);
export const homeAssistantQuery = queryOptions({
  queryKey: homeAssistantKey,
  queryFn: ({ signal }) => loadHomeAssistant(signal),
  staleTime: 30_000,
  retry: false,
});
export function useHomeAssistantSettings() {
  return useQuery(homeAssistantQuery);
}
export const connectHomeAssistant = (url: string, token: string) => connectV1({ url, token });
export const removeHomeAssistant = () => removeV1();

export function httpsLink(url: string): string | null {
  try {
    return new URL(url).protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

export function tokenPage(address: string): string | null {
  try {
    const url = new URL(address.trim());
    return url.protocol === 'https:' && !url.username && !url.password
      ? `${url.origin}/profile/security`
      : null;
  } catch {
    return null;
  }
}
