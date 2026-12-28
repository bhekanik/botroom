import { useRef, type ComponentProps, type ReactElement } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Kbd } from '@/components/ui/kbd';
import { tooltipEscapes } from './tooltip-escapes';

const panelMoving = () => !!document.querySelector('[data-panel-moving]');

export function IconTip({
  label,
  keys,
  children,
  ...place
}: {
  label: string;
  keys?: string | undefined;
  children: ReactElement;
} & Pick<ComponentProps<typeof TooltipContent>, 'side' | 'align' | 'sideOffset'>) {
  const movedUnderPointer = useRef(false);
  return (
    <Tooltip
      onOpenChange={(open, details) => {
        if (!open && details.reason === 'escape-key' && details.event)
          tooltipEscapes.add(details.event);
        if (
          open &&
          (panelMoving() || (details.reason === 'trigger-hover' && movedUnderPointer.current))
        )
          details.cancel();
      }}
    >
      <TooltipTrigger
        render={children}
        onPointerEnter={() => {
          movedUnderPointer.current = panelMoving();
        }}
        onPointerMove={(event) => {
          if (event.movementX || event.movementY) movedUnderPointer.current = false;
        }}
      />
      <TooltipContent {...place} aria-label={keys ? `${label} ${keys}` : label}>
        {label}
        {keys && <Kbd>{keys}</Kbd>}
      </TooltipContent>
    </Tooltip>
  );
}
