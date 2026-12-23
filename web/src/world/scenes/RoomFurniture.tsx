import { depthZ, isCompact, type SceneSize } from '../scene';
import { type FurnitureRow, type Spot } from '../sim';
import { PROP_ASSETS } from './room-assets';
import { pxAt, COUNTER, project, drawnAt, TV, deskTop, NOOK } from './room-layout';
import { Button } from '@/components/ui/button';

export function Sofa({ row, size }: { row: FurnitureRow; size: SceneSize }) {
  const drawn = drawnAt(row.d, size);
  const feet = project(0, row.d, size).py;
  const left = pxAt(row.x0, size.w);
  const right = pxAt(row.x1, size.w);
  const spanW = Math.max(110, right - left);
  const height = Math.max(drawn * 1.15, spanW / PROP_ASSETS.sofa.ratio);
  const width = Math.max(spanW, height * PROP_ASSETS.sofa.ratio);
  const cx = (left + right) / 2;

  return (
    <div
      aria-hidden="true"
      className="ws wr-prop wr-sofa"
      data-part="sofa-back"
      style={{
        left: Math.round(cx - width / 2),
        top: Math.round(feet - height * 0.72),
        width: Math.round(width),
        height: Math.round(height),
        zIndex: depthZ(row.d - 0.06),
      }}
    >
      <span className="wr-ground-shadow" />
      <img src={PROP_ASSETS.sofa.src} alt="" draggable={false} className="wr-prop-img" />
    </div>
  );
}

export function Desk({ row, size }: { row: FurnitureRow; size: SceneSize }) {
  const top = deskTop(row.d, size);
  const bottom = project(0, row.d, size).py;
  const left = pxAt(row.x0, size.w);
  const right = pxAt(row.x1, size.w);
  const w = Math.max(96, (right - left) * 1.14);
  const h = Math.max(bottom - top + 20, w / PROP_ASSETS.desk.ratio);
  const cx = (left + right) / 2;

  return (
    <div
      aria-hidden="true"
      className="ws wr-prop wr-desk"
      data-part="desk-front"
      style={{
        left: Math.round(cx - w / 2),
        top: Math.round(top - h * 0.12),
        width: Math.round(w),
        height: Math.round(h),
        zIndex: depthZ(row.d),
      }}
    >
      <span className="wr-ground-shadow wr-ground-shadow--desk" />
      <img src={PROP_ASSETS.desk.src} alt="" draggable={false} className="wr-prop-img" />
    </div>
  );
}

export function Armchair({ spot, size }: { spot: Spot; size: SceneSize }) {
  const drawn = drawnAt(spot.d, size);
  const feet = project(0, spot.d, size).py;
  const cx = pxAt(spot.x, size.w);
  const height = drawn * 1.62;
  const width = height * PROP_ASSETS.armchair.ratio;

  return (
    <div
      aria-hidden="true"
      className="ws wr-prop wr-armchair"
      data-part="chair-back"
      style={{
        left: Math.round(cx - width / 2),
        top: Math.round(feet - height * 0.84),
        width: Math.round(width),
        height: Math.round(height),
        zIndex: depthZ(spot.d - 0.06),
      }}
    >
      <span className="wr-ground-shadow" />
      <img src={PROP_ASSETS.armchair.src} alt="" draggable={false} className="wr-prop-img" />
    </div>
  );
}

export function Counter({ size }: { size: SceneSize }) {
  const left = Math.max(0, pxAt(COUNTER.x0, size.w) - size.w * 0.025);
  const right = pxAt(COUNTER.x1, size.w);
  const depth = COUNTER.spot - 0.04;
  const base = project(0, depth, size).py;
  const drawn = drawnAt(COUNTER.spot, size);
  const width = Math.max(right - left + 16, drawn * 1.72);
  const height = width / PROP_ASSETS.counter.ratio;

  return (
    <div
      aria-hidden="true"
      className="ws wr-prop wr-counter"
      data-part="counter-front"
      style={{
        left: Math.round(left),
        top: Math.round(base - height * 0.96),
        width: Math.round(width),
        height: Math.round(height),
        zIndex: depthZ(depth),
      }}
    >
      <span className="wr-ground-shadow" />
      <div className="wr-espresso-steam">
        <span />
        <span />
        <span />
      </div>
      <img src={PROP_ASSETS.counter.src} alt="" draggable={false} className="wr-prop-img" />
    </div>
  );
}

export function Tv({ size }: { size: SceneSize }) {
  const drawn = drawnAt(TV.d, size);
  const feet = project(0, TV.d, size).py;
  const cx = pxAt(TV.x, size.w);
  const k = isCompact(size) ? 0.78 : 1;
  const width = Math.min(drawn * 1.85 * k, (size.w - cx) * 1.92);
  const height = width / PROP_ASSETS.tv.ratio;
  const z = depthZ(TV.d);

  return (
    <>
      <div
        aria-hidden="true"
        className="ws ws-tv-glow"
        style={{
          left: Math.round(cx - width * 1.35),
          top: Math.round(feet - height * 1.25),
          width: Math.round(width * 2.1),
          height: Math.round(height * 1.5),
          zIndex: z - 1,
          borderRadius: '50%',
        }}
      />
      <div
        aria-hidden="true"
        className="ws wr-prop wr-tv"
        data-part="tv-frame"
        style={{
          left: Math.round(cx - width / 2),
          top: Math.round(feet - height * 0.94),
          width: Math.round(width),
          height: Math.round(height),
          zIndex: z + 1,
        }}
      >
        <span className="wr-ground-shadow" />
        <img src={PROP_ASSETS.tv.src} alt="" draggable={false} className="wr-prop-img wr-tv-img" />
      </div>
    </>
  );
}

export function Pouf({ spot, size }: { spot: Spot; size: SceneSize }) {
  const drawn = drawnAt(spot.d, size);
  const feet = project(0, spot.d, size).py;
  const cx = pxAt(spot.x, size.w);
  const width = drawn * 0.94;
  const height = width / PROP_ASSETS.pouf.ratio;

  return (
    <div
      aria-hidden="true"
      className="ws wr-prop wr-pouf"
      data-part="pouf"
      style={{
        left: Math.round(cx - width / 2),
        top: Math.round(feet - height * 0.68),
        width: Math.round(width),
        height: Math.round(height),
        zIndex: depthZ(spot.d - 0.02),
      }}
    >
      <span className="wr-ground-shadow" />
      <img src={PROP_ASSETS.pouf.src} alt="" draggable={false} className="wr-prop-img" />
    </div>
  );
}

export function Cushion({ spot, size }: { spot: Spot; size: SceneSize }) {
  const drawn = drawnAt(spot.d, size);
  const feet = project(0, spot.d, size).py;
  const cx = pxAt(spot.x, size.w);
  const width = drawn * 1.24;
  const height = width / PROP_ASSETS.cushion.ratio;

  return (
    <div
      aria-hidden="true"
      className="ws wr-prop wr-cushion"
      data-part="cushion"
      style={{
        left: Math.round(cx - width / 2),
        top: Math.round(feet - height * 0.56),
        width: Math.round(width),
        height: Math.round(height),
        zIndex: depthZ(spot.d - 0.05),
      }}
    >
      <span className="wr-ground-shadow" />
      <img src={PROP_ASSETS.cushion.src} alt="" draggable={false} className="wr-prop-img" />
    </div>
  );
}

export function Basket({ row, size }: { row: FurnitureRow; size: SceneSize }) {
  const drawn = drawnAt(row.d, size);
  const feet = project(0, row.d, size).py;
  const left = pxAt(row.x0, size.w) - drawn * 0.42;
  const right = pxAt(row.x1, size.w) + drawn * 0.42;
  const width = Math.max(drawn * 1.5, right - left);
  const height = width / PROP_ASSETS.basket.ratio;
  const cx = (left + right) / 2;
  const top = Math.round(feet - height * 0.7);

  return (
    <>
      <div
        aria-hidden="true"
        className="ws wr-prop wr-basket"
        data-part="basket-back"
        style={{
          left: Math.round(cx - width / 2),
          top,
          width: Math.round(width),
          height: Math.round(height),
          zIndex: depthZ(row.d - 0.1),
        }}
      >
        <span className="wr-ground-shadow" />
        <img src={PROP_ASSETS.basket.src} alt="" draggable={false} className="wr-prop-img" />
      </div>
      <div
        aria-hidden="true"
        className="ws wr-prop wr-basket-front"
        data-part="basket-front"
        style={{
          left: Math.round(cx - width / 2),
          top,
          width: Math.round(width),
          height: Math.round(height),
          zIndex: depthZ(row.d + 0.1),
        }}
      >
        <img src={PROP_ASSETS.basketFront.src} alt="" draggable={false} className="wr-prop-img" />
      </div>
    </>
  );
}

export function FloorLamp({
  lampX,
  lampBase,
  lampH,
  nookDrawn,
  onToggle,
}: {
  lampX: number;
  lampBase: number;
  lampH: number;
  nookDrawn: number;
  onToggle?: () => void;
}) {
  const height = lampH + nookDrawn * 0.42;
  const width = Math.max(46, height * PROP_ASSETS.lamp.ratio * 1.25);
  const top = lampBase - height + 4;
  const z = depthZ(NOOK.d - 0.1);

  return (
    <>
      <div
        aria-hidden="true"
        className="ws ws-lamp-glow"
        style={{
          left: Math.round(lampX - lampH * 0.95),
          top: Math.round(top - lampH * 0.45),
          width: Math.round(lampH * 1.9),
          height: Math.round(lampH * 1.9),
          zIndex: 2,
          borderRadius: '50%',
        }}
      />
      <Button
        variant="bare"
        className="ws wr-prop ws-floor-lamp-btn"
        data-part="lamp-shade"
        aria-label="Toggle floor lamp"
        onClick={onToggle}
        style={{
          left: Math.round(lampX - width / 2),
          top: Math.round(top),
          width: Math.round(width),
          height: Math.round(height),
          zIndex: z + 1,
        }}
      >
        <span className="wr-ground-shadow wr-ground-shadow--lamp" />
        <img
          src={PROP_ASSETS.lamp.src}
          alt=""
          draggable={false}
          className="wr-prop-img wr-lamp-img"
        />
      </Button>
    </>
  );
}
