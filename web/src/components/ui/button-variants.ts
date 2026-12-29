import { cva } from 'class-variance-authority';

const shape =
  "inline-flex shrink-0 items-center justify-center border border-transparent bg-clip-padding font-medium whitespace-nowrap transition-[color,background-color,border-color,box-shadow,opacity] duration-[120ms] outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/60 active:not-aria-[haspopup]:opacity-75 active:duration-[70ms] disabled:pointer-events-none disabled:opacity-50 data-disabled:pointer-events-none data-disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";

export const buttonVariants = cva('group/button', {
  variants: {
    variant: {
      default: `${shape} bg-primary text-primary-foreground hover:bg-primary/90`,
      outline: `${shape} border-input bg-transparent text-foreground hover:bg-accent aria-expanded:bg-accent aria-pressed:bg-accent`,
      secondary: `${shape} bg-accent text-foreground hover:bg-accent/80 aria-expanded:bg-accent`,
      ghost: `${shape} text-muted-foreground hover:bg-accent hover:text-foreground aria-expanded:bg-accent aria-expanded:text-foreground aria-pressed:bg-accent aria-pressed:text-foreground`,
      'ghost-destructive': `${shape} text-muted-foreground hover:bg-destructive/10 hover:text-destructive`,
      inverse: `${shape} bg-foreground text-background hover:opacity-90`,
      sidebar: `${shape} text-muted-foreground hover:bg-sidebar-accent hover:text-foreground aria-expanded:bg-sidebar-accent aria-expanded:text-foreground`,
      destructive: `${shape} border-destructive/70 text-destructive hover:bg-destructive/8`,
      link: 'rounded-sm font-medium underline underline-offset-4 transition-colors duration-[120ms] outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-50',
      quiet:
        'flex items-center gap-1 rounded-md text-sm text-muted-foreground transition-colors duration-[120ms] outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/60 disabled:pointer-events-none disabled:opacity-50',
      row: 'flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors duration-[120ms] outline-none hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:ring-3 focus-visible:ring-ring/60 focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-50',
      bare: '',
    },
    size: {
      default:
        'h-8 gap-1.5 rounded-md px-3 text-sm has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
      xs: "h-6 gap-1 rounded-md px-2 text-xs has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
      sm: "h-7 gap-1.5 rounded-md px-2 text-sm has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
      lg: 'h-9 gap-1.5 rounded-md px-4 text-sm has-data-[icon=inline-end]:pr-3 has-data-[icon=inline-start]:pl-3',
      xl: 'h-11 gap-2 rounded-lg px-5 text-base',
      icon: 'size-8 rounded-md',
      'icon-xl': 'size-10 rounded-lg',
      'icon-xs': "size-6 rounded-md [&_svg:not([class*='size-'])]:size-3",
      'icon-sm': 'size-7 rounded-md',
      'icon-lg': 'size-9 rounded-md',
      none: '',
    },
  },
  defaultVariants: {
    variant: 'default',
    size: 'default',
  },
});
