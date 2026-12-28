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

export const ROOM_LOOKS: readonly RoomLook[] = [
  {
    id: 'lounge',
    name: 'Lounge',
    window: 'arch',
    counter: 'kettle',
  },
  { id: 'library', name: 'Library', window: 'tall', counter: 'trolley' },
  { id: 'kitchen', name: 'Kitchen', window: 'wide', counter: 'sink' },
  { id: 'studio', name: 'Studio', window: 'grid', counter: 'bench' },
];

export function roomIndex(day: number) {
  return ((day % ROOM_LOOKS.length) + ROOM_LOOKS.length) % ROOM_LOOKS.length;
}
