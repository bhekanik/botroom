import type { ComponentType } from 'react';

import type { Sky } from './daylight';
import type { Arrangement, Layout, Seat } from './sim';

export type Projection = { px: number; py: number; scale: number; z: number };

export type Box = { left: number; top: number; width: number; height: number; z: number };

export type SceneSize = { w: number; h: number };

export type RoomClockTime = { hour: number; minute: number };

export type Scene = {
  id: string;
  name: string;
  variant?: string;
  layout(size: SceneSize): Layout;
  project(x: number, d: number, size: SceneSize): Projection;
  lightDirection?(x: number, lamp: number | undefined, lights: boolean): number;
  botSize(size: SceneSize): number;
  laptop(at: Projection, drawn: number, size: SceneSize, seat: Seat): Box;
  Set: ComponentType<
    SceneSize & {
      arrangement: Arrangement;
      sky?: Sky;
      clockTime?: RoomClockTime;
      onToggleLights?: () => void;
    }
  >;
};

export const depthZ = (d: number) => 10 + Math.round(d * 1000);
export const BUBBLE_Z = 3000;

export const isCompact = (size: SceneSize) => size.h < 420;
