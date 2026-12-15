import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useShortcut, LAYER_SELECTOR } from '@/shortcuts';
import { useSearch } from '@tanstack/react-router';
import { useWorkspace } from '@/workspace-context';
import { useSettingsNavigation } from '@/routes';
import type { SettingsParam } from '@/routes';
import { loadSettingsDialog } from './preload-settings';

const SettingsDialog = lazy(() =>
  loadSettingsDialog().then((module) => ({ default: module.SettingsDialog })),
);

export function SettingsHost() {
  const { settings } = useSearch({ strict: false }) as { settings?: SettingsParam };
  const { narrow } = useWorkspace();
  const nav = useSettingsNavigation();
  const [loaded, setLoaded] = useState(false);
  if (settings && !loaded) setLoaded(true);

  const opener = useRef<HTMLElement | null>(null);
  const open = !!settings;
  useEffect(() => {
    if (open) return;
    if (
      !opener.current &&
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== document.body
    )
      opener.current = document.activeElement;
    const track = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement && !event.target.closest(LAYER_SELECTOR))
        opener.current = event.target;
    };
    document.addEventListener('focusin', track);
    return () => document.removeEventListener('focusin', track);
  }, [open]);

  useShortcut('settings', () => {
    if (!settings) nav.open(narrow ? 'menu' : 'general');
  });

  return loaded ? (
    <Suspense fallback={null}>
      <SettingsDialog opener={opener} />
    </Suspense>
  ) : null;
}
