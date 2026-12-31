import { useEffect, useEffectEvent } from 'react';
import { createKeybindingsHandler } from 'tinykeys';
import { GLOBAL_IDS, SHORTCUTS, type ShortcutId } from './catalog';
import { contextOf, isComposing, layerOpen, mayRun, type KeyContext } from './policy';

type Claim = { run: (event: KeyboardEvent) => void };
const claims = new Map<ShortcutId, Claim[]>();

function claim(id: ShortcutId, entry: Claim): () => void {
  claims.set(id, [...(claims.get(id) ?? []), entry]);
  return () => {
    const rest = (claims.get(id) ?? []).filter((item) => item !== entry);
    if (rest.length) claims.set(id, rest);
    else claims.delete(id);
  };
}

export function dispatch(
  id: ShortcutId,
  pressed: string,
  event: KeyboardEvent,
  context: KeyContext = contextOf(event),
): boolean {
  const top = claims.get(id)?.at(-1);
  if (!top || !mayRun(id, pressed, context)) return false;
  event.preventDefault();
  top.run(event);
  return true;
}

const runTop = (id: ShortcutId) => {
  const top = claims.get(id)?.at(-1);
  top?.run(new KeyboardEvent('keydown'));
  return !!top;
};

let composerWanted = false;
export function takeComposerRequest(): boolean {
  const wanted = composerWanted;
  composerWanted = false;
  return wanted;
}

export function writeMessage(openConversation: (() => void) | null) {
  if (layerOpen() || runTop('composer')) return;
  composerWanted = true;
  if (openConversation) openConversation();
  else runTop('search');
}

export function createHandler() {
  const map: Record<string, (event: KeyboardEvent) => void> = {};
  for (const id of GLOBAL_IDS) {
    for (const pressed of SHORTCUTS[id].keys)
      map[pressed] = (event) => {
        dispatch(id, pressed, event);
      };
  }
  return createKeybindingsHandler(map, { ignore: (event) => event.repeat || isComposing(event) });
}

let lastInput: 'keyboard' | 'pointer' | null = null;
export const lastInputMethod = () => lastInput;

export function useKeyboardHost() {
  useEffect(() => {
    const handler = createHandler();
    const key = (event: KeyboardEvent) => {
      if (!['Shift', 'Meta', 'Control', 'Alt'].includes(event.key)) lastInput = 'keyboard';
    };
    const pointer = () => {
      lastInput = 'pointer';
    };
    window.addEventListener('keydown', handler);
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', pointer, true);
    return () => {
      window.removeEventListener('keydown', handler);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('pointerdown', pointer, true);
    };
  }, []);
}

export function useShortcut(id: ShortcutId, run: (event: KeyboardEvent) => void, enabled = true) {
  const handle = useEffectEvent(run);
  useEffect(() => {
    if (!enabled) return;
    return claim(id, { run: (event) => handle(event) });
  }, [id, enabled]);
}
