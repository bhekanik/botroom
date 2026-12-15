import { queryOptions, useQuery } from '@tanstack/react-query';
import {
  configureAppleHealth,
  disconnectAppleHealth,
  readAppleHealth,
  revokeAppleHealthWebhook,
  rotateAppleHealthWebhook,
  type AppleHealthSettings,
  type AppleHealthWebhookToken,
} from '@/data';

export type { AppleHealthSettings, AppleHealthWebhookToken };
export const appleHealthKey = ['apple-health'] as const;

export const loadAppleHealth = (signal?: AbortSignal) => readAppleHealth(signal);
export const appleHealthQuery = queryOptions({
  queryKey: appleHealthKey,
  queryFn: ({ signal }) => loadAppleHealth(signal),
  staleTime: 30_000,
  retry: false,
});

export function useAppleHealthSettings() {
  return useQuery(appleHealthQuery);
}

export {
  configureAppleHealth,
  disconnectAppleHealth,
  revokeAppleHealthWebhook,
  rotateAppleHealthWebhook,
};
