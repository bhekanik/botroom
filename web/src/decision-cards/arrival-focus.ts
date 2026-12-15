import { useEffect, useEffectEvent, useRef } from 'react';

const COMPOSER_ID = 'composer-message';
export const TYPING_PAUSE_MS = 2000;
export const ARRIVAL_KEY_GUARD_MS = 1000;

const handled = new Set<string>();
let lastComposerKey = -Infinity;
export function resetArrivalFocus() {
  handled.clear();
  lastComposerKey = -Infinity;
}

const NOT_TEXT = new Set([
  'button',
  'submit',
  'reset',
  'checkbox',
  'radio',
  'range',
  'color',
  'file',
  'image',
  'hidden',
]);
export function typingIn(active: Element | null): boolean {
  if (!(active instanceof HTMLElement)) return false;
  if (active.id === COMPOSER_ID)
    return (
      (active as HTMLTextAreaElement).value.trim() !== '' ||
      performance.now() - lastComposerKey < TYPING_PAUSE_MS
    );
  if (
    active.isContentEditable ||
    active instanceof HTMLTextAreaElement ||
    active instanceof HTMLSelectElement
  )
    return true;
  return active instanceof HTMLInputElement && !NOT_TEXT.has(active.type);
}

export function useArrivalFocus(
  chatId: string | null,
  live: string | null,
  ready: boolean,
  announce: (cardId: string) => void,
) {
  const scope = useRef<string | null>(null);
  const say = useEffectEvent(announce);
  useEffect(() => {
    const rememberKey = (event: KeyboardEvent) => {
      if (event.target instanceof Element && event.target.id === COMPOSER_ID)
        lastComposerKey = performance.now();
    };
    document.addEventListener('keydown', rememberKey, true);
    return () => document.removeEventListener('keydown', rememberKey, true);
  }, []);
  useEffect(() => {
    if (!ready || !chatId) return;
    if (scope.current !== chatId) {
      scope.current = chatId;
      if (live) handled.add(`${chatId}:${live}`);
      return;
    }
    if (!live || handled.has(`${chatId}:${live}`)) return;
    let frame = 0,
      frames = 0,
      done = false;
    const finish = () => {
      done = true;
      handled.add(`${chatId}:${live}`);
    };
    const attempt = () => {
      if (done || document.visibilityState === 'hidden') return;
      const card = document.getElementById(live);
      if (!card?.matches('article[tabindex="0"]')) {
        if (++frames < 60) frame = requestAnimationFrame(attempt);
        else {
          finish();
          say(live);
        }
        return;
      }
      finish();
      const active = document.activeElement;
      if (typingIn(active) || active?.closest('[data-bot-panel]') || card.closest('[inert]')) {
        say(live);
        return;
      }
      card.dataset.arrivalFocus = String(performance.now());
      card.focus({ preventScroll: true });
    };
    const onVisibility = () => {
      cancelAnimationFrame(frame);
      attempt();
    };
    document.addEventListener('visibilitychange', onVisibility);
    attempt();
    return () => {
      done = true;
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [chatId, live, ready]);
}

export function arrivalGuarded(card: HTMLElement): boolean {
  const at = Number(card.dataset.arrivalFocus);
  return Number.isFinite(at) && at > 0 && performance.now() - at < ARRIVAL_KEY_GUARD_MS;
}
