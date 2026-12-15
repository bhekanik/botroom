import { ShortcutsDialog } from './ShortcutsDialog';
import { setHelpOpen } from './help-open';
import { useKeyboardHost, useShortcut } from './registry';

export function KeyboardLayer() {
  useKeyboardHost();
  useShortcut('help', () => setHelpOpen(true));
  return <ShortcutsDialog />;
}
