import { useId } from 'react';
import { cn } from '@/lib';
import {
  ARCH_PATH,
  BOTROOM_ICON_PALETTES,
  COLLEAGUE_PATH,
  MAC_TRANSFORM,
  MASKABLE_TRANSFORM,
  SQUIRCLE_FULL,
  SQUIRCLE_INSET,
  type BotroomIconMode,
  type BotroomIconVariant,
  type ModePalette,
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

function BotroomIconFilters({
  id,
  isMac,
  isClipped,
  showDetail,
}: {
  id: IdFn;
  isMac: boolean;
  isClipped: boolean;
  showDetail: boolean;
}) {
  return (
    <>
      {isMac && (
        <filter id={id('macDrop')} x="-30%" y="-25%" width="160%" height="165%">
          <feDropShadow dx="0" dy="26" stdDeviation="24" floodColor="#000000" floodOpacity="0.50" />
          <feDropShadow dx="0" dy="6" stdDeviation="6" floodColor="#000000" floodOpacity="0.32" />
        </filter>
      )}
      {isClipped && (
        <clipPath id={id('tileClip')}>
          <path d={SQUIRCLE_FULL} />
        </clipPath>
      )}
      {showDetail && (
        <>
          <filter id={id('softBlur')} x="-30%" y="-40%" width="160%" height="200%">
            <feGaussianBlur stdDeviation="20" />
          </filter>
          <filter id={id('colleagueLift')} x="-15%" y="-15%" width="130%" height="145%">
            <feDropShadow
              dx="0"
              dy="22"
              stdDeviation="24"
              floodColor="#030408"
              floodOpacity="0.62"
            />
          </filter>
        </>
      )}
      <clipPath id={id('archClip')}>
        <path d={ARCH_PATH} />
      </clipPath>
      <clipPath id={id('bodyClip')}>
        <path d={COLLEAGUE_PATH} />
      </clipPath>
    </>
  );
}

function BotroomIconGradients({ id, palette }: { id: IdFn; palette: ModePalette }) {
  return (
    <>
      <linearGradient
        id={id('stageBg')}
        x1="512"
        y1="0"
        x2="512"
        y2="1024"
        gradientUnits="userSpaceOnUse"
      >
        <stop offset="0%" stopColor={palette.bgTop} />
        <stop offset="48%" stopColor={palette.bgMid} />
        <stop offset="100%" stopColor={palette.bgBot} />
      </linearGradient>
      <linearGradient
        id={id('archFill')}
        x1="512"
        y1="98"
        x2="512"
        y2="886"
        gradientUnits="userSpaceOnUse"
      >
        <stop offset="0%" stopColor={palette.archTop} />
        <stop offset="56%" stopColor={palette.archMid} />
        <stop offset="100%" stopColor={palette.archBot} />
      </linearGradient>
      <radialGradient id={id('warmLamp')} cx="512" cy="148" r="410" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor={palette.lampInner} />
        <stop offset="62%" stopColor={palette.lampOuter} />
        <stop offset="100%" stopColor="rgba(0,0,0,0)" />
      </radialGradient>
      <radialGradient id={id('coolDepth')} cx="512" cy="540" r="390" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor={palette.coolAura} />
        <stop offset="68%" stopColor="rgba(0,0,0,0)" />
      </radialGradient>
      <linearGradient
        id={id('archRim')}
        x1="512"
        y1="98"
        x2="512"
        y2="886"
        gradientUnits="userSpaceOnUse"
      >
        <stop offset="0%" stopColor={palette.archRimHi} />
        <stop offset="48%" stopColor="rgba(255,255,255,0.09)" />
        <stop offset="100%" stopColor={palette.archRimLo} />
      </linearGradient>
      <linearGradient
        id={id('threshLine')}
        x1="184"
        y1="886"
        x2="840"
        y2="886"
        gradientUnits="userSpaceOnUse"
      >
        <stop offset="0%" stopColor="rgba(255,255,255,0)" />
        <stop offset="22%" stopColor={palette.threshMid} />
        <stop offset="50%" stopColor={palette.threshMid} />
        <stop offset="78%" stopColor={palette.threshMid} />
        <stop offset="100%" stopColor="rgba(255,255,255,0)" />
      </linearGradient>
      <radialGradient
        id={id('bodyFill')}
        cx="468"
        cy="322"
        r="548"
        fx="466"
        fy="286"
        gradientUnits="userSpaceOnUse"
      >
        <stop offset="0%" stopColor={palette.bodyHi} />
        <stop offset="44%" stopColor={palette.bodyMid} />
        <stop offset="100%" stopColor={palette.bodyLo} />
      </radialGradient>
      <radialGradient
        id={id('crownLight')}
        cx="512"
        cy="248"
        r="290"
        gradientUnits="userSpaceOnUse"
      >
        <stop offset="0%" stopColor="rgba(255,255,255,0.34)" />
        <stop offset="52%" stopColor="rgba(255,255,255,0.05)" />
        <stop offset="100%" stopColor="rgba(255,255,255,0)" />
      </radialGradient>
      <radialGradient id={id('chinLight')} cx="512" cy="818" r="275" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor={palette.chinBounce} />
        <stop offset="100%" stopColor="rgba(255,255,255,0)" />
      </radialGradient>
      <linearGradient
        id={id('bodyRim')}
        x1="512"
        y1="244"
        x2="512"
        y2="803"
        gradientUnits="userSpaceOnUse"
      >
        <stop offset="0%" stopColor={palette.bodyRim} />
        <stop offset="32%" stopColor="rgba(255,255,255,0.14)" />
        <stop offset="100%" stopColor="rgba(255,255,255,0)" />
      </linearGradient>
      <linearGradient
        id={id('eyeFill')}
        x1="0"
        y1="434"
        x2="0"
        y2="588"
        gradientUnits="userSpaceOnUse"
      >
        <stop offset="0%" stopColor={palette.eyeTop} />
        <stop offset="100%" stopColor={palette.eyeBot} />
      </linearGradient>
      <linearGradient
        id={id('tileRim')}
        x1="512"
        y1="0"
        x2="512"
        y2="1024"
        gradientUnits="userSpaceOnUse"
      >
        <stop offset="0%" stopColor={palette.tileRimTop} />
        <stop offset="42%" stopColor="rgba(255,255,255,0.18)" />
        <stop offset="100%" stopColor={palette.tileRimBot} />
      </linearGradient>
    </>
  );
}

function BotroomColleagueMark({
  id,
  palette,
  showDetail,
}: {
  id: IdFn;
  palette: ModePalette;
  showDetail: boolean;
}) {
  return (
    <>
      <g filter={showDetail ? `url(#${id('colleagueLift')})` : undefined}>
        <path d={COLLEAGUE_PATH} fill={`url(#${id('bodyFill')})`} />
        <g clipPath={`url(#${id('bodyClip')})`}>
          <rect x="200" y="230" width="624" height="585" fill={`url(#${id('crownLight')})`} />
          <rect x="200" y="230" width="624" height="585" fill={`url(#${id('chinLight')})`} />
        </g>
        <path
          d={COLLEAGUE_PATH}
          fill="none"
          stroke={`url(#${id('bodyRim')})`}
          strokeWidth={showDetail ? 5 : 8}
        />
      </g>
      <g>
        {showDetail && (
          <>
            <path
              d="M 386 551 A 37 37 0 0 0 460 551"
              fill="none"
              stroke={palette.eyeLowerRim}
              strokeWidth="4.5"
              strokeLinecap="round"
            />
            <path
              d="M 564 551 A 37 37 0 0 0 638 551"
              fill="none"
              stroke={palette.eyeLowerRim}
              strokeWidth="4.5"
              strokeLinecap="round"
            />
          </>
        )}
        <rect x="386" y="436" width="74" height="150" rx="37" fill={`url(#${id('eyeFill')})`} />
        <rect x="564" y="436" width="74" height="150" rx="37" fill={`url(#${id('eyeFill')})`} />
        {showDetail && (
          <>
            <circle cx="408" cy="468" r="7.5" fill={palette.eyeGlint} />
            <circle cx="586" cy="468" r="7.5" fill={palette.eyeGlint} />
          </>
        )}
      </g>
    </>
  );
}

function BotroomIconScene({
  id,
  palette,
  isClipped,
  isMaskable,
  showDetail,
}: {
  id: IdFn;
  palette: ModePalette;
  isClipped: boolean;
  isMaskable: boolean;
  showDetail: boolean;
}) {
  const strokeWidth = showDetail ? 4.5 : 8;
  return (
    <>
      <rect width="1024" height="1024" fill={`url(#${id('stageBg')})`} />
      <g transform={isMaskable ? MASKABLE_TRANSFORM : undefined}>
        <path d={ARCH_PATH} fill={`url(#${id('archFill')})`} />
        <g clipPath={`url(#${id('archClip')})`}>
          <rect x="128" y="90" width="768" height="804" fill={`url(#${id('coolDepth')})`} />
          <rect x="128" y="90" width="768" height="804" fill={`url(#${id('warmLamp')})`} />
          {showDetail && (
            <>
              <path
                d={ARCH_PATH}
                fill="none"
                stroke="#030408"
                strokeWidth="26"
                opacity="0.54"
                filter={`url(#${id('softBlur')})`}
              />
              <ellipse
                cx="512"
                cy="824"
                rx="252"
                ry="40"
                fill="#030408"
                opacity="0.78"
                filter={`url(#${id('softBlur')})`}
              />
            </>
          )}
        </g>
        <path
          d={ARCH_PATH}
          fill="none"
          stroke={`url(#${id('archRim')})`}
          strokeWidth={strokeWidth}
        />
        <line
          x1="194"
          y1="886"
          x2="830"
          y2="886"
          stroke={`url(#${id('threshLine')})`}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
        />
        <BotroomColleagueMark id={id} palette={palette} showDetail={showDetail} />
      </g>
      {isClipped ? (
        <path
          d={SQUIRCLE_INSET}
          fill="none"
          stroke={`url(#${id('tileRim')})`}
          strokeWidth={showDetail ? 12 : 18}
        />
      ) : (
        <rect
          x="6"
          y="6"
          width="1012"
          height="1012"
          fill="none"
          stroke={`url(#${id('tileRim')})`}
          strokeWidth="12"
        />
      )}
    </>
  );
}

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
  const showDetail = size >= 48;
  const scene = (
    <BotroomIconScene
      id={id}
      palette={palette}
      isClipped={isClipped}
      isMaskable={variant === 'maskable'}
      showDetail={showDetail}
    />
  );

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
        <BotroomIconFilters id={id} isMac={isMac} isClipped={isClipped} showDetail={showDetail} />
        <BotroomIconGradients id={id} palette={palette} />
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
        {scene}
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
