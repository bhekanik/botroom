import { lazyDialog } from '@/lib';

const palette = lazyDialog(() => import('./PaletteDialog').then((module) => module.PaletteDialog));

export const PaletteDialog = palette.Component;
export const preloadPalette = palette.preload;
