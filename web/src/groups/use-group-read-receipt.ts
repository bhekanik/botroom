import { useEffect, useRef } from 'react';
import { groupActions, type Group, type Transcript } from '@/data';
import { useWorkspace } from '@/workspace-context';

export function useGroupReadReceipt(group: Group | undefined, transcript: Transcript | undefined) {
  const { refresh, settled } = useWorkspace();
  const read = useRef<string | null>(null);
  useEffect(() => {
    if (!group || !transcript || !settled) return;
    const failed = group.roster?.signal === 'failure';
    if (group.unread === 0 && !failed) {
      read.current = null;
      return;
    }
    const key = `${transcript.readThrough}:${failed}`;
    if (document.visibilityState !== 'visible' || read.current === key) return;
    read.current = key;
    void groupActions.read(group.id, transcript.readThrough).then(
      () => refresh(),
      () => {
        read.current = null;
      },
    );
  }, [group, transcript, settled, refresh]);
}
