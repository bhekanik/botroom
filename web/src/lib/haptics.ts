import { useEffect, useState } from 'react';

const key = 'botroom.haptics';
const duration = { enable: 8, reaction: 8, copy: 10, send: 14 };
let temporary: boolean | undefined;

function supported() {
  return navigator.maxTouchPoints > 0 && 'vibrate' in navigator;
}

function enabled() {
  if (temporary !== undefined) return temporary;
  try {
    return localStorage.getItem(key) === 'on';
  } catch {
    return false;
  }
}

function pulse(action: keyof typeof duration) {
  if (document.hidden || !document.hasFocus()) return false;
  if (navigator.userActivation && !navigator.userActivation.isActive) return false;
  try {
    return navigator.vibrate(duration[action]);
  } catch {
    return false;
  }
}

export function haptic(action: 'reaction' | 'copy' | 'send') {
  if (supported() && enabled()) pulse(action);
}

export function useHaptics() {
  const [on, setOn] = useState(enabled);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    function changed(event: StorageEvent) {
      if (event.key !== key && event.key !== null) return;
      temporary = undefined;
      setBlocked(false);
      setOn(enabled());
    }
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, []);
  function set(next: boolean) {
    if (next === on) return;
    if (next && !pulse('enable')) {
      setBlocked(true);
      return;
    }
    try {
      localStorage.setItem(key, next ? 'on' : 'off');
      temporary = undefined;
    } catch {
      temporary = next;
    }
    setBlocked(false);
    setOn(next);
  }
  return { available: supported(), on, set, blocked };
}
