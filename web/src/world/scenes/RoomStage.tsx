import type { Sky } from '../daylight';
import { ROOM_PLATES } from './room-assets';
import { Button } from '@/components/ui/button';

type Props = {
  w: number;
  h: number;
  floorLine: number;
  roomId: string;
  lampX: number;
  lampShadeY: number;
  sky?: Sky;
  onToggleLights?: () => void;
};

const MOTES = [
  { x: 56, y: 36, d: 0 },
  { x: 61, y: 48, d: 1.7 },
  { x: 52, y: 54, d: 3.1 },
  { x: 66, y: 42, d: 2.3 },
  { x: 58, y: 60, d: 4.2 },
];

export function RoomStage({
  w,
  h,
  floorLine,
  roomId,
  lampX,
  lampShadeY,
  sky,
  onToggleLights,
}: Props) {
  const plate = ROOM_PLATES[roomId] ?? ROOM_PLATES.lounge!;
  const phase = sky?.phase ?? 'day';
  const showMotes = phase === 'day' || phase === 'golden' || phase === 'dawn';

  return (
    <>
      <div
        aria-hidden="true"
        className="ws ws-stage-backdrop"
        style={{ left: 0, top: 0, width: w, height: h, zIndex: 0 }}
      >
        <img src={plate.night} alt="" draggable={false} className="ws-plate ws-plate--night" />
        <img src={plate.day} alt="" draggable={false} className="ws-plate ws-plate--day" />
        <div className="ws-stage-dimmer" />
        <div className="ws-stage-phase-tint" />
      </div>

      <div
        aria-hidden="true"
        className="ws ws-ambient-layer"
        style={{ left: 0, top: 0, width: w, height: h, zIndex: 2 }}
      >
        <div
          className="ws-pendant-bloom"
          style={{
            left: Math.round(w * plate.pendantX - w * 0.24),
            top: Math.round(floorLine * 0.02),
            width: Math.round(w * 0.48),
            height: Math.round(h * 0.62),
          }}
        />
        <div
          className="ws-floorlamp-bloom"
          style={{
            left: Math.round(lampX - w * 0.26),
            top: Math.round(lampShadeY - h * 0.26),
            width: Math.round(w * 0.52),
            height: Math.round(h * 0.68),
          }}
        />
        <div
          className="ws-cooler-bubbles"
          style={{
            left: Math.round(w * plate.coolerX),
            top: Math.round(floorLine * plate.coolerY),
            width: Math.max(18, Math.round(w * 0.032)),
            height: Math.max(24, Math.round(floorLine * 0.16)),
          }}
        >
          <span />
          <span />
          <span />
        </div>
        {showMotes &&
          MOTES.map((m, idx) => (
            <span
              key={idx}
              className="ws-sun-mote"
              style={{
                left: `${m.x}%`,
                top: `${m.y}%`,
                animationDelay: `${-m.d}s`,
              }}
            />
          ))}
      </div>

      <Button
        variant="bare"
        className="ws ws-pendant-hotspot"
        data-part="pendant"
        aria-label="Toggle pendant light"
        onClick={onToggleLights}
        style={{
          left: Math.round(w * plate.pendantX - Math.max(28, w * 0.05)),
          top: Math.round(floorLine * 0.04),
          width: Math.max(56, Math.round(w * 0.1)),
          height: Math.max(48, Math.round(floorLine * 0.36)),
          zIndex: 4,
        }}
      />
    </>
  );
}
