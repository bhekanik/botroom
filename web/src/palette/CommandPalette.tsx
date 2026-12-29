import { useEffect } from 'react';
import { useShortcut } from '@/shortcuts';
import { PaletteDialog } from './load-dialog';
import { isPaletteOpen, setPaletteOpen, usePaletteOpen } from './open';

export function CommandPalette() {
  const open = usePaletteOpen();
  useShortcut('search', () => setPaletteOpen(!isPaletteOpen()));
  useEffect(() => () => setPaletteOpen(false), []);
  return <PaletteDialog open={open} onOpenChange={setPaletteOpen} />;
}
