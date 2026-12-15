import type { KeyboardEvent } from 'react';
import { isComposing } from '@/shortcuts';
import { arrivalGuarded } from './arrival-focus';

export type CardAction = {
  label: string;
  onClick: () => void;
  tone?: 'primary' | 'secondary' | 'destructive' | 'quiet' | 'link';
  disabled?: boolean;
  type?: 'button' | 'submit';
};

export function visualOrder(actions: readonly CardAction[]): CardAction[] {
  const row = actions.filter((action) => action.tone !== 'link');
  return [
    ...row.filter((action) => action.tone !== 'primary'),
    ...row.filter((action) => action.tone === 'primary'),
    ...actions.filter((action) => action.tone === 'link'),
  ];
}

export function handleCardShortcut(
  event: KeyboardEvent<HTMLElement>,
  actions: CardAction[] | undefined,
  held: boolean,
) {
  if (event.target !== event.currentTarget || !actions?.length || !/^[1-3]$/.test(event.key))
    return;
  if (
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    event.shiftKey ||
    event.repeat ||
    isComposing(event.nativeEvent)
  )
    return;
  if (arrivalGuarded(event.currentTarget)) return;
  const action = visualOrder(actions)[Number(event.key) - 1];
  if (action && !action.disabled && !held) {
    event.preventDefault();
    action.onClick();
  }
}
