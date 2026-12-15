export const loadDialog = () =>
  import('./PaletteDialog').then((module) => ({ default: module.PaletteDialog }));

export const preloadPalette = () => loadDialog();
