import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { readThrough } from '@/data';
import { useToast } from '@/components';
import { useLive } from '@/live';
import { useWorkspace } from '@/workspace-context';
import { unreadGroups, unreadThrough } from './mark-all-read';

export function useMarkAllRead() {
  const { state, refresh } = useWorkspace();
  const { offline } = useLive();
  const toast = useToast();
  const through = unreadThrough(state);
  const groups = useMemo(() => unreadGroups({ groups: state.groups }), [state.groups]);
  const context = state.attention?.context ?? '';
  const running = useRef(false);
  const latest = useRef<() => Promise<void>>(undefined);
  const run = useCallback(async () => {
    if (running.current || through === null) return;
    running.current = true;
    try {
      await readThrough({ through, context, ...(groups.length ? { groups } : {}) });
      toast.show('Marked as read');
    } catch {
      toast.show('Couldn’t mark them as read.', {
        label: 'Try again',
        run: () => void latest.current?.(),
      });
    } finally {
      running.current = false;
      await refresh().catch(() => {});
    }
  }, [through, groups, context, toast, refresh]);
  useLayoutEffect(() => {
    latest.current = run;
  }, [run]);
  return { run, available: through !== null && !offline };
}
