import type { ComponentProps, ReactElement } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Kbd } from '@/components/ui/kbd';
import { hideTooltip, tooltipEscapes } from './tooltip-events';

export function IconTip({
  label,
  disabled,
  keys,
  children,
  ...place
}: {
  label: string;
  disabled?: boolean;
  keys?: string | undefined;
  children: ReactElement;
} & Pick<ComponentProps<typeof TooltipContent>, 'side' | 'align' | 'sideOffset'>) {
  return (
    <Tooltip
      disabled={disabled}
      onOpenChange={(open, details) => {
        if (!open && details.reason === 'escape-key' && details.event)
          tooltipEscapes.add(details.event);
        if (open && hideTooltip(details.reason)) details.cancel();
      }}
    >
      <TooltipTrigger render={children} />
      {!disabled && (
        <TooltipContent {...place} aria-label={keys ? `${label} ${keys}` : label}>
          {label}
          {keys && <Kbd>{keys}</Kbd>}
        </TooltipContent>
      )}
    </Tooltip>
  );
}
