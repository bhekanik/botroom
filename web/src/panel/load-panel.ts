import { lazyView } from '@/lib';

export const { Component: PanelPages, preload: preloadPanel } = lazyView(() =>
  import('./PanelPages').then((module) => module.PanelPages),
);
