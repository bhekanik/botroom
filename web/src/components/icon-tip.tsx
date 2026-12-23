import type { ComponentProps, ReactElement } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Kbd } from '@/components/ui/kbd';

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
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent {...place}>
        {label}
        {keys && <Kbd>{keys}</Kbd>}
      </TooltipContent>
    </Tooltip>
  );
}
