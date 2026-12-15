import type { QueryClient } from '@tanstack/react-query';

export const loadSettingsDialog = () => import('./SettingsDialog');

export function preloadSettings(client: QueryClient) {
  void loadSettingsDialog().catch(() => {});
  void import('./settings-prefetch')
    .then((module) => module.prefetchAllSettings(client))
    .catch(() => {});
}
