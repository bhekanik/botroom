import type { ComponentType } from 'react';
import type { RoomClockTime, SceneSize } from '../scene';

export type RoomLook = {
  id: string;
  name: string;
  window: WindowKind;
  counter: 'kettle' | 'trolley' | 'sink' | 'bench';
  Decor?: ComponentType<DecorProps>;
};

export type WindowKind = 'arch' | 'tall' | 'wide' | 'grid';

export type DecorProps = SceneSize & {
  floorLine: number;
  window: { left: number; top: number; width: number; height: number };
  doorLeft: number;
  clockTime?: RoomClockTime;
};
