export const isApple = (
  platform: string = typeof navigator === 'object' ? navigator.platform : '',
) => /Mac|iPhone|iPad|iPod/.test(platform);

const APPLE: Record<string, string> = {
  $mod: '⌘',
  Meta: '⌘',
  Control: '⌃',
  Alt: '⌥',
  Shift: '⇧',
  Enter: '↵',
  Escape: 'Esc',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Backspace: '⌫',
  Tab: '⇥',
};
const OTHER: Record<string, string> = {
  $mod: 'Ctrl',
  Meta: 'Win',
  Control: 'Ctrl',
  Alt: 'Alt',
  Shift: 'Shift',
  Enter: 'Enter',
  Escape: 'Esc',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Backspace: 'Backspace',
  Tab: 'Tab',
};
const APPLE_ORDER = ['Control', 'Alt', 'Shift', '$mod', 'Meta'];

export function keyCaps(press: string, platform?: string): string[] {
  const apple = isApple(platform);
  const names = apple ? APPLE : OTHER;
  const parts = press.split(/(?<=\w|\])\+/);
  const key = parts.pop() ?? '';
  if (apple) parts.sort((a, b) => APPLE_ORDER.indexOf(a) - APPLE_ORDER.indexOf(b));
  return [
    ...parts.map((part) => names[part] ?? part),
    names[key] ?? (key.length === 1 ? key.toUpperCase() : key),
  ];
}

export function keyText(press: string, platform?: string): string {
  return keyCaps(press, platform).join(isApple(platform) ? '' : '+');
}

export function ariaKeys(press: string, platform?: string): string {
  const mod = isApple(platform) ? 'Meta' : 'Control';
  return press
    .split(/(?<=\w|\])\+/)
    .map((part) =>
      part === '$mod'
        ? mod
        : part === 'Escape'
          ? 'Escape'
          : part.length === 1
            ? part.toUpperCase()
            : part,
    )
    .join('+');
}
