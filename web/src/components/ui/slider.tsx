import * as React from 'react';
import * as SliderPrimitive from '@ui-sdk/react/slider';
import { cn } from 'cn';

function Slider({ className, ...props }: React.ComponentProps<typeof SliderPrimitive.Slider>) {
  return (
    <SliderPrimitive.Slider
      className={cn('data-horizontal:w-full data-vertical:h-full', className)}
      {...props}
    />
  );
}

function SliderControl({
  className,
  ...props
}: React.ComponentProps<typeof SliderPrimitive.SliderControl>) {
  return (
    <SliderPrimitive.SliderControl
      className={cn(
        'relative flex w-full cursor-pointer touch-none items-center select-none data-disabled:cursor-default data-disabled:opacity-50 data-vertical:h-full data-vertical:min-h-40 data-vertical:w-auto data-vertical:flex-col',
        className,
      )}
      {...props}
    />
  );
}

function SliderTrack({
  className,
  ...props
}: React.ComponentProps<typeof SliderPrimitive.SliderTrack>) {
  return (
    <SliderPrimitive.SliderTrack
      className={cn(
        'relative grow overflow-hidden rounded-full bg-border select-none data-horizontal:h-1 data-horizontal:w-full data-vertical:h-full data-vertical:w-1',
        className,
      )}
      {...props}
    />
  );
}

function SliderIndicator({
  className,
  ...props
}: React.ComponentProps<typeof SliderPrimitive.SliderIndicator>) {
  return (
    <SliderPrimitive.SliderIndicator
      className={cn(
        'rounded-full bg-foreground select-none data-horizontal:h-full data-vertical:w-full',
        className,
      )}
      {...props}
    />
  );
}

function SliderThumb({
  className,
  ...props
}: React.ComponentProps<typeof SliderPrimitive.SliderThumb>) {
  return (
    <SliderPrimitive.SliderThumb
      className={cn(
        'block size-3 shrink-0 rounded-full bg-foreground shadow-sm ring-ring/60 transition-[width,height,box-shadow] duration-[120ms] select-none after:absolute after:-inset-2 has-focus-visible:ring-2 data-disabled:hidden',
        className,
      )}
      {...props}
    />
  );
}

export { Slider, SliderControl, SliderTrack, SliderIndicator, SliderThumb };
