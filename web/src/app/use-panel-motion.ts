import { useLayoutEffect, useRef, useState } from 'react';
import { pauseHoverTipsUntilMove } from '@/components';
import { prefersReducedMotion } from '@/decision-cards';

export function usePanelMotion(open: boolean, scope: string | null) {
  const dock = useRef<HTMLDivElement>(null);
  const active = useRef<Animation | null>(null);
  const target = useRef(open);
  const [owner, setOwner] = useState(open ? scope : null);
  if (owner !== scope && (open || owner)) setOwner(open ? scope : null);
  const closing = !open && owner !== null && owner === scope;

  useLayoutEffect(() => {
    const panel = dock.current;
    return () => {
      active.current?.cancel();
      active.current = null;
      if (panel) delete panel.ownerDocument.body.dataset.panelMoving;
    };
  }, [owner]);

  useLayoutEffect(() => {
    const panel = dock.current;
    if (!panel || target.current === open) return;
    target.current = open;
    if (!owner) return;
    pauseHoverTipsUntilMove();
    if (active.current) {
      active.current.reverse();
      return;
    }
    panel.ownerDocument.body.dataset.panelMoving = '';
    const reduced = prefersReducedMotion();
    const content = panel.firstElementChild;
    const width = content instanceof HTMLElement && content.style.width;
    const hidden = reduced
      ? { opacity: 0 }
      : { marginRight: '-' + (width || panel.offsetWidth + 'px') };
    const shown = reduced ? { opacity: 1 } : { marginRight: '0px' };
    const animation = panel.animate?.(open ? [hidden, shown] : [shown, hidden], {
      duration: reduced ? 80 : open ? 180 : 150,
      easing: reduced ? 'linear' : open ? 'cubic-bezier(0.2, 0, 0, 1)' : 'ease-in',
      fill: 'both',
    });
    active.current = animation;
    const finish = () => {
      if (active.current !== animation) return;
      delete panel.ownerDocument.body.dataset.panelMoving;
      if (!target.current) {
        setOwner(null);
      } else {
        animation?.cancel();
        active.current = null;
      }
    };
    void (animation?.finished ?? Promise.resolve()).then(finish, finish);
  }, [open, owner]);

  return { dock, closing };
}
