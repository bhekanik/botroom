import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { errorMessage, setViewSettings, type WorkspaceState } from '@/data';
import { useWorkspace } from './workspace-context';

const SNAPSHOTS = ['state'] as const;
let newest = 0;

export function useNerdView(): { on: boolean; set: (on: boolean) => Promise<string | null> } {
  const { state, refresh } = useWorkspace();
  const client = useQueryClient();
  const set = useCallback(
    async (on: boolean): Promise<string | null> => {
      const write = (nerdView: boolean) =>
        client.setQueriesData<WorkspaceState>(
          { queryKey: SNAPSHOTS },
          (snapshot) =>
            snapshot && { ...snapshot, viewSettings: { ...snapshot.viewSettings, nerdView } },
        );
      const before = state.viewSettings.nerdView;
      const mine = ++newest;
      write(on);
      try {
        await setViewSettings({ nerdView: on });
        await refresh();
        return null;
      } catch (error) {
        if (mine === newest) write(before);
        return errorMessage(error);
      }
    },
    [client, refresh, state.viewSettings.nerdView],
  );
  return { on: state.viewSettings.nerdView, set };
}
