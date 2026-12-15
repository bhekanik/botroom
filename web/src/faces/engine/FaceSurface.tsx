import type { Ref } from 'react';
import { DEFAULT_ROLL } from './face-frame';

type Surface = { uid: string; room: boolean };

export function FacePaint({ uid, room, fill }: Surface & { fill: readonly string[] }) {
  return room ? (
    <>
      <radialGradient id={`${uid}-grad`} cx="50%" cy="35%" r="65%" fy="24%">
        <stop stopColor={`color-mix(in srgb, ${fill[1]}, #fff4df 12%)`} />
        <stop offset="35%" stopColor={fill[1]} />
        <stop offset="75%" stopColor={`color-mix(in srgb, ${fill[1]}, #27141a 21%)`} />
        <stop offset="100%" stopColor={`color-mix(in srgb, ${fill[1]}, #190e15 46%)`} />
      </radialGradient>
      <linearGradient id={`${uid}-side`} gradientTransform={`rotate(${-DEFAULT_ROLL} .5 .5)`}>
        <stop stopColor="var(--edge-left)" stopOpacity=".72" />
        <stop offset="13%" stopColor="var(--side-left)" stopOpacity=".31" />
        <stop offset="50%" stopColor={fill[1]} stopOpacity="0" />
        <stop offset="87%" stopColor="var(--side-right)" stopOpacity=".31" />
        <stop offset="100%" stopColor="var(--edge-right)" stopOpacity=".72" />
      </linearGradient>
      <linearGradient
        id={`${uid}-bounce`}
        x2="0"
        y2="1"
        gradientTransform={`rotate(${-DEFAULT_ROLL} .5 .5)`}
      >
        <stop stopColor="var(--key-color)" stopOpacity=".82" />
        <stop offset="14%" stopColor="var(--key-color)" stopOpacity=".12" />
        <stop offset="44%" stopColor="var(--key-color)" stopOpacity="0" />
        <stop offset="82%" stopColor="var(--bounce)" stopOpacity="var(--bounce-strength)" />
        <stop offset="100%" stopColor="#1b0c09" stopOpacity=".28" />
      </linearGradient>
    </>
  ) : (
    <linearGradient id={`${uid}-grad`} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stopColor={fill[0]} />
      <stop offset="55%" stopColor={fill[1]} />
      <stop offset="100%" stopColor={fill[2]} />
    </linearGradient>
  );
}

export function FaceSurface({
  uid,
  room,
  bodyPath,
  initialPath,
  paint,
  edge,
}: Surface & { bodyPath: Ref<SVGPathElement>; initialPath: string; paint: string; edge?: string }) {
  return (
    <>
      {' '}
      <path
        id={room ? `${uid}-surface` : undefined}
        ref={bodyPath}
        data-part="body"
        d={initialPath}
        fill={room ? undefined : paint}
        stroke={room ? undefined : edge}
        strokeWidth={!room && edge ? 1 : undefined}
        vectorEffect={!room && edge ? 'non-scaling-stroke' : undefined}
      />
      {room && (
        <>
          <use href={`#${uid}-surface`} fill={`url(#${uid}-side)`} />
          <use
            href={`#${uid}-surface`}
            fill={`url(#${uid}-bounce)`}
            stroke={`url(#${uid}-bounce)`}
            strokeWidth={3}
          />
        </>
      )}
    </>
  );
}
