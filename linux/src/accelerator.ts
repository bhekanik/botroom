export type KeyPress = Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>;

const NAMED: Record<string, string> = {
  Space: 'Space',
  Enter: 'Enter',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Insert: 'Insert',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Semicolon: ';',
  Minus: '-',
  Equal: '=',
};

const keyOf = (code: string) =>
  /^Key([A-Z])$/.exec(code)?.[1] ??
  /^Digit([0-9])$/.exec(code)?.[1] ??
  /^(F(?:[1-9]|1[0-9]|2[0-4]))$/.exec(code)?.[1] ??
  NAMED[code] ??
  null;

export function acceleratorOf(press: KeyPress): string | null {
  const key = keyOf(press.code);
  if (!key || !(press.ctrlKey || press.altKey || press.metaKey)) return null;
  return [
    press.ctrlKey && 'Ctrl',
    press.altKey && 'Alt',
    press.shiftKey && 'Shift',
    press.metaKey && 'Super',
    key,
  ]
    .filter(Boolean)
    .join('+');
}
