import { isChord, SHORTCUTS, type ShortcutId } from './catalog';

const TEXT_INPUT_TYPES = new Set([
  '',
  'text',
  'search',
  'email',
  'url',
  'tel',
  'password',
  'number',
  'date',
  'datetime-local',
  'month',
  'time',
  'week',
]);

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  if (target instanceof HTMLInputElement) return TEXT_INPUT_TYPES.has(target.type);
  const role = target.getAttribute('role');
  return role === 'textbox' || role === 'searchbox' || role === 'combobox';
}

export const LAYER_SELECTOR = '[role="dialog"], [role="alertdialog"], [role="menu"]';
export const layerOpen = (root: ParentNode = document) => !!root.querySelector(LAYER_SELECTOR);

export type KeyContext = { editable: boolean; layer: boolean };
export const contextOf = (event: KeyboardEvent): KeyContext => ({
  editable: isEditableTarget(event.target),
  layer: layerOpen(),
});

export const isComposing = (event: Pick<KeyboardEvent, 'isComposing' | 'keyCode'>) =>
  event.isComposing || event.keyCode === 229;

export function mayRun(id: ShortcutId, pressed: string, context: KeyContext): boolean {
  const def = SHORTCUTS[id];
  if (context.editable && !isChord(pressed)) return false;
  if (context.layer && !('overLayer' in def && def.overLayer)) return false;
  return true;
}
