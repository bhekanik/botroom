import type { Sky } from '../daylight';
import { depthZ, type RoomClockTime, type Scene, type SceneSize } from '../scene';
import { type Arrangement } from '../sim';
import { ROOM_PLATES } from './room-assets';
import { RoomStage } from './RoomStage';
import { type WindowKind, type RoomLook } from './room-look';
import {
  FLOOR_LINE,
  STUDIO_LAMP,
  pxAt,
  LOUNGE,
  drawnAt,
  NOOK,
  pastimeProps,
  project,
  DESK_AHEAD,
  deskTop,
  layout,
  botSize,
} from './room-layout';
import {
  Sofa,
  Desk,
  Basket,
  Counter,
  Tv,
  Pouf,
  Armchair,
  Cushion,
  FloorLamp,
} from './RoomFurniture';
import { Button } from '@/components/ui/button';
export { type RoomLook, type WindowKind, type DecorProps } from './room-look';

export function windowBox(kind: WindowKind, { w, h }: SceneSize) {
  const floorLine = h * FLOOR_LINE;
  const [width, ratio] =
    kind === 'tall'
      ? [Math.min(w * 0.12, h * 0.19), 1.85]
      : kind === 'wide'
        ? [Math.min(w * 0.26, h * 0.4), 0.62]
        : kind === 'grid'
          ? [Math.min(w * 0.2, h * 0.3), 1.05]
          : [Math.min(w * 0.17, h * 0.26), 1.3];
  const height = width * ratio;
  const cx = pxAt(LOUNGE.window, w);
  return { left: cx - width / 2, top: floorLine - height - h * 0.075, width, height, cx };
}

function roomSet(look: RoomLook) {
  return function RoomSet({
    w,
    h,
    arrangement,
    sky,
    onToggleLights,
  }: SceneSize & {
    arrangement: Arrangement;
    sky?: Sky;
    clockTime?: RoomClockTime;
    onToggleLights?: () => void;
  }) {
    const studio = look.id === 'studio';
    const size = { w, h };
    const floorLine = h * FLOOR_LINE;
    const nookDrawn = drawnAt(NOOK.d, size);
    const lampX = pxAt(arrangement.lamp?.x ?? (studio ? STUDIO_LAMP.x : NOOK.left), w);
    const props = pastimeProps(size);
    const lampBase = project(0, NOOK.d - 0.1, size).py;
    const lampH = nookDrawn * 2.15;
    const shadeTop = studio ? h * 0.19 : lampBase - lampH - nookDrawn * 0.28;

    return (
      <>
        <RoomStage
          w={w}
          h={h}
          floorLine={floorLine}
          roomId={look.id}
          lampX={lampX}
          lampShadeY={shadeTop}
          sky={sky}
          onToggleLights={onToggleLights}
        />

        {arrangement.rows.lounge.map((row, r) => (
          <Sofa key={`sofa-${r}`} row={row} size={size} />
        ))}
        {arrangement.rows.work.map((row, r) => (
          <Desk key={`desk-${r}`} row={row} size={size} />
        ))}

        {studio ? (
          <Button
            variant="bare"
            className="ws ws-pendant-hotspot"
            aria-label="Toggle floor lamp"
            data-part="lamp-shade"
            onClick={onToggleLights}
            style={{ left: lampX - 24, top: shadeTop - 24, width: 48, height: 48, zIndex: 4 }}
          />
        ) : (
          <FloorLamp
            lampX={lampX}
            lampBase={lampBase}
            lampH={lampH}
            nookDrawn={nookDrawn}
            onToggle={onToggleLights}
          />
        )}

        {arrangement.rows.nook.map((row, r) => (
          <Basket key={`basket-${r}`} row={row} size={size} />
        ))}

        {props.counter && <Counter size={size} />}
        <Tv size={size} />
        {props.poufs.map((pouf) => (
          <Pouf key={pouf.id} spot={pouf} size={size} />
        ))}
        {props.armchair && <Armchair spot={props.armchair} size={size} />}
        {props.cushion && <Cushion spot={props.cushion} size={size} />}
      </>
    );
  };
}

export function roomSceneFor(look: RoomLook): Scene {
  return {
    id: 'room',
    name: look.name,
    variant: look.id,
    layout: (size) => layout(size, look.id === 'studio'),
    project,
    botSize,
    lightDirection(x, lamp, lights) {
      const pendant = (ROOM_PLATES[look.id] ?? ROOM_PLATES.lounge!).pendantX;
      const right = pxAt(lamp ?? STUDIO_LAMP.x, 1);
      const mix = Math.min(1, Math.max(0, 0.5 + (x - (pendant + right) / 2) * 5));
      const source = lights ? pendant + (right - pendant) * mix : LOUNGE.window;
      return Math.round(Math.tanh((source - x) * 6) * 16) / 16;
    },
    laptop(at, drawn, size, seat) {
      const width = drawn * 0.56;
      const height = drawn * 0.36;
      const deskD = seat.d + DESK_AHEAD;
      return {
        left: at.px - width / 2,
        top: (seat.raise ? at.py - drawn * 0.22 : deskTop(deskD, size)) - height + 2,
        width,
        height,
        z: depthZ(deskD) + 2,
      };
    },
    Set: roomSet(look),
  };
}

export const LOUNGE_LOOK: RoomLook = {
  id: 'lounge',
  name: 'Lounge',
  window: 'arch',
  counter: 'kettle',
};
