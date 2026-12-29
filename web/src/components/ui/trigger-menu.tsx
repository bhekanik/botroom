import * as React from 'react';
import * as TriggerMenuPrimitive from '@ui-sdk/react/trigger-menu';
import { cn } from 'cn';

const TriggerMenu = TriggerMenuPrimitive.TriggerMenu;
const TriggerMenuInput = TriggerMenuPrimitive.TriggerMenuInput;

function TriggerMenuContent({
  className,
  sideOffset = 8,
  ...props
}: React.ComponentProps<typeof TriggerMenuPrimitive.TriggerMenuContent>) {
  return (
    <TriggerMenuPrimitive.TriggerMenuContent
      sideOffset={sideOffset}
      className={cn(
        'max-h-[min(18rem,var(--available-height,18rem))] w-72 max-w-(--available-width) anchored-popup origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95',
        className,
      )}
      {...props}
    />
  );
}

const TriggerMenuList = TriggerMenuPrimitive.TriggerMenuList;

function TriggerMenuItem({
  className,
  ...props
}: React.ComponentProps<typeof TriggerMenuPrimitive.TriggerMenuItem>) {
  return (
    <TriggerMenuPrimitive.TriggerMenuItem
      className={cn(
        "relative flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-sm select-none data-disabled:pointer-events-none data-disabled:opacity-50 data-highlighted:bg-accent data-highlighted:text-accent-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    />
  );
}

export { TriggerMenu, TriggerMenuInput, TriggerMenuContent, TriggerMenuList, TriggerMenuItem };
