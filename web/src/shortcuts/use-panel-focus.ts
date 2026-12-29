import { useEffect, useEffectEvent, useRef } from 'react';
import { tooltipEscapes } from '@/components';
import { contextOf, isComposing } from './policy';
import { lastInputMethod } from './registry';

export function usePanelFocus(onClose: () => void, initial: string) {
  const panel = useRef<HTMLElement>(null);
  const close = useEffectEvent(onClose);
  useEffect(() => {
    const from = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (lastInputMethod() === 'keyboard')
      panel.current?.querySelector<HTMLElement>(initial)?.focus({ preventScroll: true });
    let dismiss: KeyboardEvent | null = null;
    function check(event: KeyboardEvent) {
      dismiss = null;
      if (event.key !== 'Escape' || event.repeat || isComposing(event)) return;
      if (
        !(event.target instanceof Node && panel.current?.contains(event.target)) &&
        (event.target !== from || from === document.body)
      )
        return;
      const { editable, layer } = contextOf(event);
      if (!editable && !layer && !document.querySelector('[role="listbox"]')) dismiss = event;
    }
    function finish(event: KeyboardEvent) {
      if (event === dismiss && (!event.defaultPrevented || tooltipEscapes.has(event))) close();
    }
    window.addEventListener('keydown', check, true);
    window.addEventListener('keydown', finish);
    return () => {
      window.removeEventListener('keydown', check, true);
      window.removeEventListener('keydown', finish);
      if (
        from?.isConnected &&
        (!document.activeElement || document.activeElement === document.body)
      )
        from.focus({ preventScroll: true });
    };
  }, [initial]);
  return panel;
}
