import { useCallback } from 'react';
import { useNavigate } from '@tanstack/react-router';
import type { SettingsParam } from './sections';

export function useSettingsNavigation() {
  const navigate = useNavigate();
  const go = useCallback(
    (settings: SettingsParam | undefined, replace: boolean) => {
      void navigate({ to: '.', search: (previous) => ({ ...previous, settings }), replace });
    },
    [navigate],
  );
  return {
    open: useCallback((section: SettingsParam) => go(section, false), [go]),
    show: useCallback((section: SettingsParam) => go(section, true), [go]),
    close: useCallback(() => go(undefined, true), [go]),
  };
}
