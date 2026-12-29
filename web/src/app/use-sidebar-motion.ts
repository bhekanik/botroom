import { useLayoutEffect, useRef, useState } from 'react';
import type { WorkspaceLayout } from '@/workspace-context';
import { prefersReducedMotion } from '@/decision-cards';

function center(row: HTMLElement) {
  const box = row.querySelector('.roster-face')?.getBoundingClientRect();
  if (!box || box.bottom <= 0 || box.top >= innerHeight) return;
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

function positions(sidebar: HTMLElement) {
  const list = sidebar.querySelector('[data-sidebar-list]');
  const faces = new Map<string, { x: number; y: number }>();
  for (const row of sidebar.querySelectorAll<HTMLElement>('[data-bot-row]')) {
    const point = center(row);
    if (point && row.dataset.botRow) faces.set(row.dataset.botRow, point);
  }
  return { top: list?.getBoundingClientRect().top ?? 0, faces };
}

type SidebarChange = Pick<WorkspaceLayout, 'rail' | 'held'> & {
  origin?: ReturnType<typeof positions> | undefined;
  focus?: string | undefined;
  fadeIn?: number;
};

export function useSidebarMotion({ rail: collapsed, held }: WorkspaceLayout, narrow: boolean) {
  const sidebar = useRef<HTMLDivElement>(null);
  const [change, setChange] = useState<SidebarChange>({ rail: collapsed, held });

  useLayoutEffect(() => {
    const root = sidebar.current;
    if (!root || (collapsed === change.rail && held === change.held)) return;
    const reduced = narrow || prefersReducedMotion();
    const swap = (fadeIn = 0) => {
      const active = document.activeElement;
      const focused =
        active instanceof HTMLElement && root.contains(active) ? active.dataset : null;
      setChange({
        rail: collapsed,
        held,
        fadeIn,
        focus: focused?.botRow ?? focused?.sidebarToggle,
        origin: reduced ? undefined : positions(root),
      });
    };
    const header = root.querySelector('.home-toolbar');
    if (collapsed === change.rail || narrow || !header?.animate) {
      swap();
      return;
    }
    const fade = header.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: reduced ? 40 : collapsed ? 65 : 50,
      fill: 'both',
    });
    fade.onfinish = () => swap(reduced ? 40 : 100);
    return () => {
      fade.onfinish = null;
      fade.cancel();
    };
  }, [change, collapsed, held, narrow]);

  useLayoutEffect(() => {
    const root = sidebar.current;
    if (!root) return;
    const { focus, origin } = change;
    if (focus !== undefined && document.activeElement === document.body) {
      const target = focus ? '[data-bot-row="' + CSS.escape(focus) + '"]' : '[data-sidebar-toggle]';
      root.querySelector<HTMLElement>(target)?.focus({ preventScroll: true });
    }
    const fade = change.fadeIn
      ? root.querySelector('.home-toolbar')?.animate?.([{ opacity: 0 }, { opacity: 1 }], {
          duration: change.fadeIn,
        })
      : undefined;
    const list = root.querySelector('[data-sidebar-list]');
    if (!origin || !list) return () => fade?.cancel();
    const timing = { duration: change.rail ? 115 : 100, easing: 'cubic-bezier(0.2, 0, 0, 1)' };
    const shift = origin.top - list.getBoundingClientRect().top;
    const moving = [];
    for (const row of root.querySelectorAll<HTMLElement>('[data-bot-row]')) {
      const from = row.dataset.botRow && origin.faces.get(row.dataset.botRow);
      if (!from || !row.parentElement) continue;
      const to = center(row);
      if (to)
        moving.push({ element: row.parentElement, x: from.x - to.x, y: from.y - to.y - shift });
    }
    const movements = [{ element: list, x: 0, y: shift }, ...moving].map(({ element, x, y }) =>
      element.animate?.([{ translate: x + 'px ' + y + 'px' }, { translate: '0 0' }], timing),
    );
    return () => {
      for (const motion of movements) motion?.cancel();
      fade?.cancel();
    };
  }, [change]);

  return { sidebar, rail: change.rail, held: change.held };
}
