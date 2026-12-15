import { lazy, Suspense, useState } from 'react';
import { useShortcut } from '@/shortcuts';
import { useWorkspace } from '@/workspace-context';
import { usePanelRoute } from '@/routes';

import { preloadPanel } from './load-panel';

const BotPanelView = lazy(preloadPanel);

export function BotPanelSlot() {
  const { bot } = useWorkspace();
  const route = usePanelRoute();
  const [loaded, setLoaded] = useState(false);
  if (bot && route.tab && !loaded) setLoaded(true);

  useShortcut('panel', () => route.toggle('details'));

  return loaded ? (
    <Suspense fallback={null}>
      <BotPanelView />
    </Suspense>
  ) : null;
}
