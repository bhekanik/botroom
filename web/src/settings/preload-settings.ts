import { lazyRouteComponent } from '@tanstack/react-router';
import type { QueryClient } from '@tanstack/react-query';

export const SettingsDialog = lazyRouteComponent(
  () => import('./SettingsDialog'),
  'SettingsDialog',
);

export function preloadSettings(client: QueryClient) {
  void SettingsDialog.preload?.()?.catch(() => {});
  void import('./settings-prefetch')
    .then((module) => module.prefetchAllSettings(client))
    .catch(() => {});
}
