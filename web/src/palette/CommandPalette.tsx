import { lazy, Suspense, useEffect, useState } from 'react';
import { useShortcut } from '@/shortcuts';
import { loadDialog } from './load-dialog';
import { isPaletteOpen, setPaletteOpen, usePaletteOpen } from './open';

const PaletteDialog = lazy(loadDialog);

export function CommandPalette() {
  const open = usePaletteOpen();
  const [loaded, setLoaded] = useState(false);
  if (open && !loaded) setLoaded(true);

  useShortcut('search', () => setPaletteOpen(!isPaletteOpen()));
  useEffect(() => () => setPaletteOpen(false), []);

  return loaded ? (
    <Suspense fallback={null}>
      <PaletteDialog />
    </Suspense>
  ) : null;
}
