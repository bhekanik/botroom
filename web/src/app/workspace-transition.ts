import { parentOf, type WorkspaceSearch } from '@/routes';
import { PHONE_QUERY, SETTINGS_PAGE_QUERY } from '@/lib';
import { prefersReducedMotion } from '@/decision-cards';

type Transition = ['open-chat' | 'close-chat' | 'open-desk' | 'close-desk' | 'switch-desk'] | false;
type Location = { pathname: string; search: WorkspaceSearch; state?: { __TSR_index: number } };

const bot = (path: string) => path.startsWith('/b/');
const group = (path: string) => path.startsWith('/g/');
const conversation = (path: string) => bot(path) || group(path);
const page = (path: string) => ['/search', '/logs', '/doctor'].includes(path);

function desk(path: string) {
  if (conversation(path)) return path.split('/', 3).join('/');
  if (page(path)) return path;
}

function desktopPage(from: string, to: string): Transition {
  const before = desk(from);
  const after = desk(to);
  if (from === '/' && after) return ['open-desk'];
  if (before && to === '/') return ['close-desk'];
  if (before && after && before !== after) return ['switch-desk'];
  return false;
}

function phonePage(from: string, to: string, back: boolean): Transition {
  if (from === '/' && (conversation(to) || page(to))) return ['open-chat'];
  if (to === '/' && (conversation(from) || page(from))) return ['close-chat'];
  if (group(from) && bot(to)) return ['open-chat'];
  if (bot(from) && group(to)) return ['close-chat'];
  if (from === '/logs' && bot(to)) return ['close-chat'];
  if (bot(from) && to === '/logs') return ['open-chat'];
  if ((conversation(from) && page(to)) || (page(from) && conversation(to)))
    return [back ? 'close-chat' : 'open-chat'];
  return false;
}

export function transitionTypes(
  from: Location | undefined,
  to: Location,
  phone: boolean,
): Transition {
  if (!from) return false;
  if (!phone) return desktopPage(from.pathname, to.pathname);
  if (from.pathname !== to.pathname) {
    const back = (from.state?.__TSR_index ?? 0) > (to.state?.__TSR_index ?? 0);
    return phonePage(from.pathname, to.pathname, back);
  }
  if (from.search.settings && to.search.settings) {
    const before = from.search.settings;
    const after = to.search.settings;
    if (before === after) return false;
    if (before === 'menu') return ['open-chat'];
    if (after === 'menu') return ['close-chat'];
    if (parentOf(after) === before) return ['open-chat'];
    if (parentOf(before) === after) return ['close-chat'];
  }
  return false;
}

function routeMotion(from: Location | undefined, to: Location) {
  const query = from?.pathname === to.pathname ? SETTINGS_PAGE_QUERY : PHONE_QUERY;
  return transitionTypes(from, to, window.matchMedia?.(query).matches ?? false);
}

export function workspaceTransition(
  from: Location | undefined,
  to: Location,
): Transition | ['dissolve'] {
  const direction = routeMotion(from, to);
  if (!direction || !prefersReducedMotion()) return direction;
  return direction[0].endsWith('-desk') ? false : ['dissolve'];
}

export const supportsWorkspaceTransitions = () =>
  globalThis.document?.startViewTransition != null &&
  globalThis.CSS?.supports?.('selector(:active-view-transition-type(open-chat))');

export function fallbackMotion() {
  let current: Location | undefined;
  let motion: Animation | undefined;
  function transition(to: Location, leaving: boolean) {
    motion?.cancel();
    if (!current || document.visibilityState === 'hidden') return;
    const types = workspaceTransition(current, to);
    if (!types) return;
    const switching = types[0] === 'switch-desk';
    const reduced = prefersReducedMotion();
    const close = types[0].startsWith('close');
    if (!switching && leaving !== (!reduced && close)) return;
    const desktop = types[0].endsWith('-desk');
    const selector = desktop
      ? '.workspace-desk'
      : to.search.settings
        ? '.settings-fullscreen'
        : '#main';
    const target = document.querySelector(selector);
    if (!target?.animate) return;
    const offset = switching ? '-6px' : desktop ? '-12px' : '12%';
    const edge = reduced
      ? { opacity: 0 }
      : { transform: 'translateX(' + offset + ')', opacity: switching ? 0.2 : 0.45 };
    const shown = reduced ? { opacity: 1 } : { transform: 'translateX(0)', opacity: 1 };
    const duration = switching ? (leaving ? 64 : 96) : leaving ? 140 : 180;
    motion = target.animate(leaving ? [shown, edge] : [edge, shown], {
      duration: reduced ? 80 : duration,
      fill: leaving ? 'forwards' : 'none',
      easing: reduced ? 'linear' : leaving ? 'ease-in' : 'cubic-bezier(0.2, 0, 0, 1)',
    });
    return motion.finished.then(
      () => undefined,
      () => undefined,
    );
  }
  return {
    leave: (to: Location) => transition(to, true),
    enter: ({ toLocation }: { toLocation: Location }) => {
      void transition(toLocation, false);
      current = toLocation;
    },
  };
}
