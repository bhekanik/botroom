import * as React from 'react';
import { mergeProps, renderElement, type RenderProp } from '@ui-sdk/react/primitive';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';

type Rendered = React.HTMLAttributes<HTMLElement> & {
  ref?: React.Ref<HTMLElement>;
  render?: RenderProp;
};

const cardVariants = cva('group/card flex flex-col rounded-xl text-card-foreground', {
  variants: {
    variant: {
      default: 'border border-border bg-card',
      plain: 'bg-card',
      muted: 'bg-muted/55 text-foreground dark:bg-muted/60',
      outline: 'border border-border text-foreground',
    },
    size: {
      default: 'gap-3 p-4',
      sm: 'gap-2.5 p-3',
      list: 'divide-y divide-border/70 overflow-hidden',
      none: '',
    },
  },
  defaultVariants: { variant: 'default', size: 'default' },
});

function Card({
  className,
  variant = 'default',
  size = 'default',
  render,
  ...props
}: Rendered & VariantProps<typeof cardVariants>) {
  return renderElement(
    'div',
    mergeProps(
      { 'data-slot': 'card', 'data-variant': variant, 'data-size': size },
      { className: cn(cardVariants({ variant, size }), className) },
      props,
    ),
    render,
  );
}

export { Card };
