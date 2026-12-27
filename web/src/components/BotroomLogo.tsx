import { useId } from 'react';
import { cn } from '@/lib';
import {
  BOTROOM_ICON_PALETTES,
  MAC_TRANSFORM,
  MASKABLE_TRANSFORM,
  SQUIRCLE_FULL,
  type BotroomIconMode,
  type BotroomIconVariant,
} from './botroom-logo-tokens';

export type { BotroomIconMode, BotroomIconVariant };

export type BotroomIconProps = {
  size?: number;
  variant?: BotroomIconVariant;
  mode?: BotroomIconMode;
  decorative?: boolean;
  label?: string;
  className?: string;
};

export type BotroomWordmarkProps = {
  size?: 'sm' | 'md' | 'lg';
  responsiveText?: boolean;
  className?: string;
};

type IdFn = (name: string) => string;

const WORDMARK_SCALE = {
  sm: { icon: 24, gap: 'gap-2', text: 'text-[15px]' },
  md: { icon: 30, gap: 'gap-2.5', text: 'text-[18px]' },
  lg: { icon: 40, gap: 'gap-3', text: 'text-[24px]' },
} as const;

export function BotroomIcon({
  size = 32,
  variant = 'app',
  mode = 'default',
  decorative = false,
  label = 'Botroom',
  className,
}: BotroomIconProps) {
  const uid = useId().replace(/:/g, '');
  const id: IdFn = (name) => `${uid}-${name}`;
  const palette = BOTROOM_ICON_PALETTES[mode];
  const isMac = variant === 'macos';
  const isClipped = variant === 'app' || isMac;
  const small = size <= 32;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 1024 1024"
      width={size}
      height={size}
      role={decorative ? undefined : 'img'}
      aria-hidden={decorative || undefined}
      aria-label={decorative ? undefined : label}
      className={cn('shrink-0 select-none', className)}
    >
      <defs>
        <clipPath id={id('tileClip')}>
          <path d={SQUIRCLE_FULL} />
        </clipPath>
        <radialGradient id={id('tile')} cx="28%" cy="-8%" r="116%">
          <stop stopColor={palette.tile[0]} />
          <stop offset="0.52" stopColor={palette.tile[1]} />
          <stop offset="1" stopColor={palette.tile[2]} />
        </radialGradient>
        <linearGradient id={id('face')} x1="40%" y1="0%" x2="60%" y2="100%">
          <stop stopColor={palette.face[0]} />
          <stop offset="0.62" stopColor={palette.face[1]} />
          <stop offset="1" stopColor={palette.face[2]} />
        </linearGradient>
        <linearGradient id={id('fold')} x1="30%" y1="100%" x2="55%" y2="30%">
          <stop stopColor={palette.fold[0]} />
          <stop offset="1" stopColor={palette.fold[1]} />
        </linearGradient>
        {isMac && (
          <filter id={id('macDrop')} x="-30%" y="-25%" width="160%" height="165%">
            <feDropShadow dx="0" dy="26" stdDeviation="24" floodOpacity="0.5" />
          </filter>
        )}
        {!small && (
          <filter id={id('lift')} x="-30%" y="-25%" width="160%" height="175%">
            <feDropShadow
              dx="0"
              dy="2"
              stdDeviation="2"
              floodColor={mode === 'tinted' ? '#000' : '#060C67'}
              floodOpacity="0.36"
            />
          </filter>
        )}
      </defs>
      {isMac && (
        <path
          d={SQUIRCLE_FULL}
          transform={MAC_TRANSFORM}
          fill="#08090D"
          filter={`url(#${id('macDrop')})`}
        />
      )}
      <g
        transform={isMac ? MAC_TRANSFORM : undefined}
        clipPath={isClipped ? `url(#${id('tileClip')})` : undefined}
      >
        <rect width="1024" height="1024" fill={`url(#${id('tile')})`} />
        <g transform={variant === 'maskable' ? MASKABLE_TRANSFORM : undefined}>
          <g transform="scale(16)" filter={small ? undefined : `url(#${id('lift')})`}>
            <path fill={`url(#${id('fold')})`} d="M10 34v19c0 2.4 2 3.5 4 2.3L31 45Z" />
            <path
              fill={`url(#${id('face')})`}
              d="M10 32a22 22 0 0 1 44 0v1c0 11-7 16-18 16h-4c-11 0-22-4-22-15Z"
            />
            <path
              d="M21 32c0-6 9-6 9 0 M36 32c0-6 9-6 9 0"
              fill="none"
              stroke={palette.eye}
              strokeWidth={small ? 4 : 3.7}
              strokeLinecap="round"
            />
          </g>
        </g>
      </g>
    </svg>
  );
}

export function BotroomWordmark({
  size = 'sm',
  responsiveText = false,
  className,
}: BotroomWordmarkProps) {
  const scale = WORDMARK_SCALE[size];
  return (
    <span className={cn('inline-flex min-w-0 items-center', scale.gap, className)}>
      <BotroomIcon size={scale.icon} variant="app" decorative />
      <span
        className={cn(
          'truncate font-semibold leading-none tracking-[-0.03em] text-foreground',
          scale.text,
          responsiveText && 'hidden sm:inline',
        )}
      >
        Botroom
      </span>
    </span>
  );
}
