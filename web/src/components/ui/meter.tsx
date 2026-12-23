import * as React from 'react';
import {
  MeterIndicator as MeterIndicatorPrimitive,
  Meter as MeterPrimitive,
  MeterTrack as MeterTrackPrimitive,
} from '@ui-sdk/react/meter';
import { cn } from 'cn';

function Meter({ className, ...props }: React.ComponentProps<typeof MeterPrimitive>) {
  return <MeterPrimitive className={cn('w-full', className)} {...props} />;
}

function MeterTrack({ className, ...props }: React.ComponentProps<typeof MeterTrackPrimitive>) {
  return (
    <MeterTrackPrimitive
      className={cn('relative h-1 w-full overflow-hidden rounded-full bg-foreground/10', className)}
      {...props}
    />
  );
}

function MeterIndicator({
  className,
  ...props
}: React.ComponentProps<typeof MeterIndicatorPrimitive>) {
  return (
    <MeterIndicatorPrimitive
      className={cn('block h-full rounded-full bg-foreground/45', className)}
      {...props}
    />
  );
}

export { Meter, MeterTrack, MeterIndicator };
