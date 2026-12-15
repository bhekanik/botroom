import { lazy } from 'react';

export const loadLogsPage = () =>
  import('./LogsPage').then((module) => ({ default: module.LogsPage }));
export const LogsPage = lazy(loadLogsPage);
