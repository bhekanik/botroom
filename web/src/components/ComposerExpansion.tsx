import { useContext, useEffectEvent, useLayoutEffect, useRef, type ReactNode } from 'react';
import {
  AnimatePresence,
  PresenceContext,
  usePresence,
  LazyMotion,
  domAnimation,
  useIsPresent,
} from 'motion/react';
import * as m from 'motion/react-m';
import { prefersReducedMotion } from '@/lib';
import { composerMotion } from './composer-motion';

export function ComposerExpansion({ children }: { children: ReactNode }) {
  return (
    <AnimatePresence initial={false}>
      {children && <Expansion key="content">{children}</Expansion>}
    </AnimatePresence>
  );
}

function Expansion({ children }: { children: ReactNode }) {
  const [present, remove] = usePresence();
  const context = useContext(PresenceContext);
  const animate = useRef(context?.initial !== false);
  const content = useRef<HTMLDivElement>(null);
  const running = useRef<Animation[]>([]);
  const finish = useEffectEvent(() => {
    if (!present) remove?.();
    else {
      for (const animation of running.current) animation.cancel();
      running.current = [];
    }
  });
  useLayoutEffect(() => {
    const slot = content.current;
    const host =
      slot?.closest('form') ??
      slot?.closest('[data-player]')?.closest<HTMLElement>('[data-composer-expansion]') ??
      slot?.parentElement;
    if (present || !slot || !host || !slot.animate) return;
    const nested = slot.querySelectorAll<HTMLElement>('[data-expansion][inert]');
    const height =
      slot.getBoundingClientRect().height -
      [...nested].reduce((sum, el) => sum + el.getBoundingClientRect().height, 0);
    const move = (by: number) => {
      const margin = (Number.parseFloat(host.style.marginTop) || 0) + by;
      host.style.marginTop = margin ? margin + 'px' : '';
    };
    move(-height);
    return () => move(height);
  }, [present]);
  useLayoutEffect(() => {
    if (present && !animate.current) return;
    animate.current = true;
    const slot = content.current;
    if (!slot?.animate) {
      if (!present)
        queueMicrotask(() => {
          if (content.current) finish();
        });
      return;
    }
    if (running.current.some((animation) => animation.playState === 'running')) {
      for (const animation of running.current) animation.reverse();
      return;
    }
    const panel = slot.closest('form, [data-player]');
    const surface = panel?.querySelector<HTMLElement>('[data-composer-surface]');
    const reduced = prefersReducedMotion();
    const timing: KeyframeAnimationOptions = {
      ...composerMotion(!!present, reduced),
      fill: 'both',
    };
    const frames = reduced
      ? [{ opacity: 0 }, { opacity: 1 }]
      : [
          { transform: 'translateY(100%)', opacity: 0 },
          { transform: 'none', opacity: 1 },
        ];
    const body = slot.animate(frames, timing);
    running.current = [body];
    const height = surface?.offsetHeight;
    if (!reduced && panel && surface && height) {
      const closing = panel.querySelectorAll<HTMLElement>('[data-expansion][inert]');
      const delta = present
        ? slot.getBoundingClientRect().height
        : [...closing].reduce((n, el) => n + el.getBoundingClientRect().height, 0);
      let above = slot.parentElement?.previousElementSibling;
      while (above?.matches('[data-composer-expansion]:not(:has([inert]))')) {
        running.current.push(
          above.animate(
            [{ transform: 'translateY(' + delta + 'px)' }, { transform: 'none' }],
            timing,
          ),
        );
        above = above.previousElementSibling;
      }
      const closed = 1 - delta / height;
      running.current.push(
        surface.animate([{ transform: 'scaleY(' + closed + ')' }, { transform: 'none' }], timing),
      );
    }
    body.onfinish = () => finish();
  }, [present]);
  useLayoutEffect(
    () => () => {
      for (const animation of running.current) animation.cancel();
    },
    [],
  );
  return (
    <div data-composer-expansion className="shrink-0 overflow-clip">
      <div className="flow-root" data-expansion ref={content} inert={!present}>
        {children}
      </div>
    </div>
  );
}

type ControlsProps = { children: ReactNode; phase?: string; className?: string };

export function ComposerControls({ children, phase, className }: ControlsProps) {
  return (
    <LazyMotion features={domAnimation}>
      <AnimatePresence initial={false}>
        {children && (
          <Controls key={phase ?? 'controls'} className={className}>
            {children}
          </Controls>
        )}
      </AnimatePresence>
    </LazyMotion>
  );
}

function Controls({ children, className }: ControlsProps) {
  const present = useIsPresent();
  const group = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = group.current;
    if (present || !node?.contains(document.activeElement)) return;
    const next = node.parentElement?.querySelector<HTMLElement>(
      ':scope > [data-composer-controls]:not([inert]) [data-control-focus]',
    );
    const fallback = node
      .closest('[data-expansion]')
      ?.querySelector<HTMLElement>('[data-control-return]');
    (next ?? fallback ?? node.closest('form')?.querySelector('textarea'))?.focus({
      preventScroll: true,
    });
  }, [present]);
  const reduced = prefersReducedMotion();
  const hidden = reduced ? { opacity: 0 } : { opacity: 0, x: 6, scale: 0.95 };
  return (
    <m.div
      ref={group}
      inert={!present}
      aria-hidden={!present || undefined}
      data-composer-controls=""
      className={
        className ??
        'col-start-1 row-start-1 flex min-w-0 origin-right items-center justify-end gap-1'
      }
      initial={hidden}
      animate={{ opacity: 1, x: 0, scale: 1 }}
      exit={hidden}
      transition={{ duration: reduced ? 0.08 : present ? 0.14 : 0.1, ease: [0.2, 0.8, 0.2, 1] }}
    >
      {children}
    </m.div>
  );
}
