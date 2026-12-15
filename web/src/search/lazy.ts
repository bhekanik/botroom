import { lazy } from 'react';

export const SearchPage = lazy(() =>
  import('./SearchPage').then((module) => ({ default: module.SearchPage })),
);
