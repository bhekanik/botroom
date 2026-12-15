import { useEffect, useRef } from 'react';
import { drafts } from '@/data';
import { useLatest } from './use-latest';

export function useDraftMirror({
  draftKey,
  box,
  typable,
  write,
}: {
  draftKey: string;
  box: string;
  typable: boolean;
  write: (value: string) => void;
}) {
  const mirrored = useRef(box);
  const mounted = useRef(true);
  const show = (value: string) => {
    if (!mounted.current) return;
    mirrored.current = value;
    drafts.set(draftKey, value);
  };
  const edit = (value: string) => {
    write(value);
    show(value);
  };
  const live = useLatest({ typable, edit, box });
  useEffect(
    () =>
      drafts.subscribe(() => {
        const value = drafts.get(draftKey);
        if (value === mirrored.current || !live.current.typable) return;
        live.current.edit(value);
      }),
    [draftKey, live],
  );
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      drafts.delete(draftKey);
    };
  }, [draftKey]);
  const offer = (change: (current: string) => string): boolean => {
    if (!live.current.typable) return false;
    live.current.edit(change(live.current.box));
    return true;
  };
  return { show, edit, offer };
}
