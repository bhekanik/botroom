import { lazy } from 'react';

const loadPlayerBar = () => import('./ReadAloud').then((module) => ({ default: module.PlayerBar }));
export const PlayerBar = lazy(loadPlayerBar);
export const preloadVoice = () =>
  Promise.all([
    loadPlayerBar(),
    import('./use-dictation').then((module) => module.preloadDictation()),
  ]).then(() => undefined);
