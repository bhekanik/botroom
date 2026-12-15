export type ShortcutGroup = 'Essentials' | 'Chat' | 'Panels' | 'Messages' | 'Lists' | 'Cards';

export type ShortcutDef = {
  keys: readonly string[];
  label: string;
  group: ShortcutGroup;
  global?: true;
  overLayer?: true;
  range?: true;
  when?: string;
};

export const SHORTCUTS = {
  search: {
    keys: ['$mod+k'],
    label: 'Search and commands',
    group: 'Essentials',
    global: true,
    overLayer: true,
  },
  help: {
    keys: ['Shift+?', '$mod+/'],
    label: 'Keyboard shortcuts',
    group: 'Essentials',
    global: true,
  },
  newBot: { keys: ['$mod+n'], label: 'New bot', group: 'Essentials', global: true },
  settings: { keys: ['$mod+,'], label: 'Settings', group: 'Essentials', global: true },
  undoNotice: {
    keys: ['F6'],
    label: 'Go to Undo',
    group: 'Essentials',
    when: 'while Undo is visible',
  },
  composer: { keys: ['$mod+i'], label: 'Write a message', group: 'Chat', global: true },
  botList: { keys: ['$mod+Shift+l'], label: 'Go to the bot list', group: 'Panels', global: true },
  panel: { keys: ['$mod+.'], label: 'Bot panel', group: 'Panels', global: true },
  sidebar: {
    keys: ['$mod+\\'],
    label: 'Collapse or expand the sidebar',
    group: 'Panels',
    global: true,
  },

  send: { keys: ['Enter'], label: 'Send', group: 'Chat', when: 'in the message box' },
  newline: { keys: ['Shift+Enter'], label: 'New line', group: 'Chat', when: 'in the message box' },
  saveAnswer: {
    keys: ['$mod+Enter'],
    label: 'Save the answer',
    group: 'Cards',
    when: 'in a question’s answer box',
  },
  card: {
    keys: ['1', '2', '3'],
    label: 'Press the card’s button with that number',
    group: 'Cards',
    range: true,
    when: 'on a focused card',
  },
  moveInList: {
    keys: ['ArrowUp', 'ArrowDown'],
    label: 'Move through bots and items',
    group: 'Lists',
    when: 'in a list',
  },
  listEnds: {
    keys: ['Home', 'End'],
    label: 'First or last item',
    group: 'Lists',
    when: 'in a list',
  },
  moveInMessages: {
    keys: ['ArrowUp', 'ArrowDown'],
    label: 'Move between messages',
    group: 'Messages',
    when: 'on a message',
  },
  messageEnds: {
    keys: ['Home', 'End'],
    label: 'First or last message',
    group: 'Messages',
    when: 'on a message',
  },
  messageCopy: { keys: ['c'], label: 'Copy the message', group: 'Messages', when: 'on a message' },
  messageRegenerate: {
    keys: ['r'],
    label: 'Regenerate the reply',
    group: 'Messages',
    when: 'on the latest reply',
  },
  messageEdit: {
    keys: ['e'],
    label: 'Edit and resend',
    group: 'Messages',
    when: 'on your latest message',
  },
  messageToComposer: {
    keys: ['Escape'],
    label: 'Back to the message box',
    group: 'Messages',
    when: 'on a message',
  },
  close: { keys: ['Escape'], label: 'Close the topmost layer', group: 'Essentials' },
} as const satisfies Record<string, ShortcutDef>;

export type ShortcutId = keyof typeof SHORTCUTS;

export const GLOBAL_IDS = (Object.keys(SHORTCUTS) as ShortcutId[]).filter(
  (id) => 'global' in SHORTCUTS[id],
);

export const isChord = (keys: string) => /(^|\+)(\$mod|Control|Meta|Alt)\+/.test(keys);
