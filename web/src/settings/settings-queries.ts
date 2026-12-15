import { queryOptions } from '@tanstack/react-query';
import {
  accessRequest,
  listSessions,
  openRouterKey,
  PasskeysSchema,
  readAboutYou,
  readConnection,
  readCustomProviders,
  readOpenRouter,
  readSubscription,
  readTrustComputers,
  readUsage,
  readVault,
  usageKey,
} from '@/data';
import { trustComputersKey, trustQuery } from '@/trust';
import { aboutYouKey } from './about-you-data';
import { customProvidersKey } from './custom-providers-data';
import { vaultKey } from './secrets-data';
import { subscriptionKey } from './subscription-data';

export const SETTINGS_FRESH_MS = 60_000;
export const passkeysKey = ['settings', 'passkeys'] as const;
export const connectionKey = ['settings', 'connection'] as const;
export const devicesKey = ['settings', 'devices'] as const;

export const passkeysQuery = queryOptions({
  queryKey: passkeysKey,
  queryFn: () =>
    accessRequest('/api/auth/passkey/list-user-passkeys').then((raw) => PasskeysSchema.parse(raw)),
  staleTime: SETTINGS_FRESH_MS,
  retry: false,
});

export const connectionQuery = queryOptions({
  queryKey: connectionKey,
  queryFn: ({ signal }) => readConnection(signal),
  staleTime: SETTINGS_FRESH_MS,
  retry: false,
});

export const devicesQuery = queryOptions({
  queryKey: devicesKey,
  queryFn: async ({ signal }) => (await listSessions(signal)).sessions,
  staleTime: SETTINGS_FRESH_MS,
  retry: false,
});

export const subscriptionQuery = queryOptions({
  queryKey: subscriptionKey,
  queryFn: ({ signal }) => readSubscription(signal),
  staleTime: SETTINGS_FRESH_MS,
  retry: false,
});

export const openRouterQuery = queryOptions({
  queryKey: openRouterKey,
  queryFn: ({ signal }) => readOpenRouter(signal),
  staleTime: SETTINGS_FRESH_MS,
  retry: false,
});

export const customProvidersQuery = queryOptions({
  queryKey: customProvidersKey,
  queryFn: ({ signal }) => readCustomProviders(signal),
  staleTime: SETTINGS_FRESH_MS,
  retry: false,
});

export const aboutYouQuery = queryOptions({
  queryKey: aboutYouKey,
  queryFn: ({ signal }) => readAboutYou(signal),
  staleTime: SETTINGS_FRESH_MS,
  retry: false,
});

export const vaultQuery = queryOptions({
  queryKey: vaultKey,
  queryFn: ({ signal }) => readVault(signal),
  staleTime: SETTINGS_FRESH_MS,
  retry: false,
});

export { trustQuery };

export const trustComputersQuery = queryOptions({
  queryKey: trustComputersKey,
  queryFn: ({ signal }) => readTrustComputers(signal),
  staleTime: SETTINGS_FRESH_MS,
  retry: false,
});

export const usageCurrentQuery = queryOptions({
  queryKey: usageKey(null),
  queryFn: ({ signal }) => readUsage(null, signal),
  staleTime: SETTINGS_FRESH_MS,
  retry: false,
});
