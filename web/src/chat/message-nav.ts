import { SHORTCUTS } from '@/shortcuts';

const MESSAGE_ACTION_KEYS = {
  copy: SHORTCUTS.messageCopy.keys[0],
  regenerate: SHORTCUTS.messageRegenerate.keys[0],
  edit: SHORTCUTS.messageEdit.keys[0],
} as const;

export type MessageAction = keyof typeof MESSAGE_ACTION_KEYS;
export type MessageMove = 'previous' | 'next' | 'first' | 'last';
export type MessageIntent =
  | { type: 'move'; to: MessageMove }
  | { type: 'action'; id: MessageAction }
  | { type: 'composer' };

type KeyInput = Pick<
  KeyboardEvent,
  'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'repeat' | 'isComposing' | 'keyCode'
>;

const MOVES = new Map<string, MessageMove>([
  ['ArrowUp', 'previous'],
  ['ArrowDown', 'next'],
  ['Home', 'first'],
  ['End', 'last'],
]);
const ACTION_FOR_KEY = new Map<string, MessageAction>(
  (Object.entries(MESSAGE_ACTION_KEYS) as [MessageAction, string][]).map(([id, key]) => [key, id]),
);

export function messageIntent(event: KeyInput, onMessage: boolean): MessageIntent | undefined {
  if (event.isComposing || event.keyCode === 229) return undefined;
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return undefined;
  if (event.key === 'Escape') return { type: 'composer' };
  if (!onMessage) return undefined;
  const move = MOVES.get(event.key);
  if (move) return { type: 'move', to: move };
  const id = event.repeat ? undefined : ACTION_FOR_KEY.get(event.key.toLowerCase());
  return id ? { type: 'action', id } : undefined;
}

export function moveTo(move: MessageMove, from: number, count: number): number {
  if (count <= 0) return -1;
  switch (move) {
    case 'previous':
      return Math.max(0, from - 1);
    case 'next':
      return Math.min(count - 1, from + 1);
    case 'first':
      return 0;
    case 'last':
      return count - 1;
  }
}
