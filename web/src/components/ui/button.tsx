import * as React from 'react';
import { Button as ButtonPrimitive } from '@ui-sdk/react/button';
import type { VariantProps } from 'class-variance-authority';
import { cn } from 'cn';

import { buttonVariants } from './button-variants';

const UNSIZED = new Set(['link', 'quiet', 'row', 'bare']);

function Button({
  className,
  variant = 'default',
  size = variant && UNSIZED.has(variant) ? 'none' : 'default',
  ...props
}: React.ComponentProps<typeof ButtonPrimitive> & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive className={cn(buttonVariants({ variant, size, className }))} {...props} />
  );
}

export { Button };
