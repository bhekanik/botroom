import { useEffect, useEffectEvent, useState } from 'react';
import { AnimatePresence, domAnimation, LazyMotion, useIsPresent } from 'motion/react';
import * as m from 'motion/react-m';
import { usePrefersReducedMotion } from '@/faces';
import type { Scene } from '../scene';
import { ROOM_PLATES } from './room-assets';

const exposure = { hidden: { opacity: 0 }, visible: { opacity: 1 } };

type Props = {
  current: Scene | undefined;
  next: Scene | undefined;
  onReady: (scene: Scene) => void;
  onFailure: () => void;
};

export function RoomBackdrop({ current, next, onReady, onFailure }: Props) {
  const layers = [current, next !== current ? next : undefined].filter((scene) => !!scene);
  return (
    <div aria-hidden="true" className="ws ws-stage-backdrop">
      <LazyMotion features={domAnimation}>
        <AnimatePresence>
          {layers.map((scene) => (
            <Pictures
              key={scene.variant}
              scene={scene}
              active={scene === current}
              onReady={onReady}
              onFailure={onFailure}
            />
          ))}
        </AnimatePresence>
      </LazyMotion>
      <div className="ws-stage-dimmer" />
      <div className="ws-stage-phase-tint" />
    </div>
  );
}

function Pictures({
  scene,
  active,
  onReady,
  onFailure,
}: Pick<Props, 'onReady' | 'onFailure'> & { scene: Scene; active: boolean }) {
  const plate = ROOM_PLATES[scene.variant ?? 'lounge']!;
  const present = useIsPresent();
  const reduced = usePrefersReducedMotion();
  const [night, setNight] = useState<boolean>();
  const [day, setDay] = useState<boolean>();
  const ready = night !== undefined && day !== undefined && (night || day);
  const fail = useEffectEvent(onFailure);
  useEffect(() => {
    if (present && !active && night === false && day === false) fail();
  }, [active, day, night, present]);
  return (
    <m.div
      className="ws-plates"
      variants={exposure}
      initial={false}
      animate={ready ? 'visible' : 'hidden'}
      exit={{ opacity: 0, transition: { duration: active || !ready ? 0 : reduced ? 0.08 : 0.14 } }}
      transition={{ duration: reduced ? 0.08 : 0.18, ease: 'easeOut' }}
      onAnimationComplete={(state) => {
        if (state === 'visible' && present && !active && ready) onReady(scene);
      }}
    >
      <img
        src={plate.night}
        alt=""
        draggable={false}
        className="ws-plate ws-plate--night"
        hidden={night === false}
        onLoad={() => setNight(true)}
        onError={() => setNight(false)}
      />
      <img
        src={plate.day}
        alt=""
        draggable={false}
        className="ws-plate ws-plate--day"
        hidden={day === false}
        style={night === false ? { opacity: 1 } : undefined}
        onLoad={() => setDay(true)}
        onError={() => setDay(false)}
      />
    </m.div>
  );
}
