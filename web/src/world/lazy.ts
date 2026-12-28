import { lazyView } from '@/lib';

export const { Component: Home, preload: loadHome } = lazyView(() =>
  import('./Home').then((module) => module.Home),
);
