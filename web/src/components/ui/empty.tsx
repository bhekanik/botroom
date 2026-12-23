import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';

const emptyVariants = cva('min-w-0', {
  variants: {
    variant: {
      default: 'flex flex-col items-center justify-center gap-2 px-6 py-8 text-center',
      note: 'rounded-lg border border-dashed border-border/70 px-3.5 py-2.5',
    },
  },
  defaultVariants: { variant: 'default' },
});

function Empty({
  className,
  variant,
  ...props
}: React.ComponentProps<'div'> & VariantProps<typeof emptyVariants>) {
  return <div data-slot="empty" className={cn(emptyVariants({ variant }), className)} {...props} />;
}

function EmptyMedia({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="empty-media"
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center text-muted-foreground [&_svg:not([class*='size-'])]:size-6",
        className,
      )}
      {...props}
    />
  );
}

function EmptyTitle({ className, ...props }: React.ComponentProps<'p'>) {
  return (
    <p data-slot="empty-title" className={cn('text-base font-medium', className)} {...props} />
  );
}

function EmptyDescription({ className, ...props }: React.ComponentProps<'p'>) {
  return (
    <p
      data-slot="empty-description"
      className={cn('max-w-sm text-sm text-muted-foreground', className)}
      {...props}
    />
  );
}

export { Empty, EmptyMedia, EmptyTitle, EmptyDescription };
