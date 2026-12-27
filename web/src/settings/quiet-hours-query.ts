import { SETTINGS_FRESH_MS } from './settings-queries';
import { queryOptions } from '@tanstack/react-query';
import { readWorkspaceQuietHours, type QuietWindow, type WorkspaceQuietHoursView } from '@/data';

const validDay = (day: number) => Number.isInteger(day) && day >= 0 && day < 7;

function readableWindow(win: QuietWindow) {
  if (typeof win?.start !== 'string' || typeof win.end !== 'string') return false;
  if (win.label !== undefined && typeof win.label !== 'string') return false;
  return (
    win.kind === 'daily' ||
    (win.kind === 'weekly' && validDay(win.startDay) && validDay(win.endDay))
  );
}

export function checked(data: WorkspaceQuietHoursView) {
  if (
    !Number.isSafeInteger(data?.revision) ||
    data.revision < 0 ||
    !Array.isArray(data.windows) ||
    !data.windows.every(readableWindow)
  ) {
    throw new Error('Couldn’t load quiet hours.');
  }
  return data;
}

export const quietHoursQuery = (context: string | undefined) =>
  queryOptions({
    queryKey: ['quiet-hours', context],
    queryFn: async () => checked(await readWorkspaceQuietHours()),
    gcTime: context ? SETTINGS_FRESH_MS : 0,
    staleTime: context ? SETTINGS_FRESH_MS : 0,
    retry: false,
    networkMode: 'always',
  });
