import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { loadJournalEntry, type Row } from '@/transcript';
import { useToast } from '@/components';
import type { TranscriptHandle } from './TranscriptList';
import { holdInView } from './hold-in-view';
import { pulseTarget } from './pulse-target';

export const ENTRY_GONE = 'That entry is no longer in this conversation.';
const LOOK_FRAMES = 150;

export function useEntryLanding({
  chatId,
  ready,
  rows,
  list,
  scroller,
  begin,
}: {
  chatId: string | null;
  ready: boolean;
  rows: Row[];
  list: RefObject<TranscriptHandle | null>;
  scroller: RefObject<HTMLDivElement | null>;
  begin: () => void;
}) {
  const { at } = useSearch({ strict: false });
  const navigate = useNavigate();
  const client = useQueryClient();
  const toast = useToast();
  const latest = useRef({ rows });
  useLayoutEffect(() => {
    latest.current = { rows };
  });
  const release = useRef<() => void>(undefined);
  useEffect(() => () => release.current?.(), [chatId]);

  useEffect(() => {
    if (!at || !chatId || !ready) return;
    begin();
    let done = false,
      frame = 0,
      frames = 0,
      requested = false;
    const finish = (target: HTMLElement | null) => {
      if (done) return;
      done = true;
      if (target && scroller.current) {
        release.current?.();
        const releaseView = holdInView(scroller.current, target);
        const stopPulse = pulseTarget(target);
        release.current = () => {
          releaseView();
          stopPulse();
        };
        target.focus({ preventScroll: true });
      } else toast.show(ENTRY_GONE);
      void navigate({ to: '.', search: (prev) => ({ ...prev, at: undefined }), replace: true });
    };
    const attempt = () => {
      if (done) return;
      const found = scroller.current?.querySelector<HTMLElement>(
        `[data-anchor="${CSS.escape(at)}"]`,
      );
      if (found) return finish(found);
      const row = latest.current.rows.find(
        (candidate) => 'anchor' in candidate && candidate.anchor === at,
      );
      if (row && list.current?.has(row.key)) list.current.scrollToKey(row.key, 'center');
      else if (!row && !requested) {
        requested = true;
        void loadJournalEntry(client, chatId, at.slice('entry-'.length)).then((ok) => {
          if (!ok && !done) finish(null);
        });
      }
      if (++frames < LOOK_FRAMES) frame = requestAnimationFrame(attempt);
      else finish(null);
    };
    attempt();
    return () => {
      done = true;
      cancelAnimationFrame(frame);
    };
  }, [at, chatId, ready, begin, client, list, scroller, navigate, toast]);

  return !!at;
}
