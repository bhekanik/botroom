import { LOUNGE_LOOK, roomSceneFor, type RoomLook } from './room';

export const ROOM_LOOKS: readonly RoomLook[] = [
  LOUNGE_LOOK,
  { id: 'library', name: 'Library', window: 'tall', counter: 'trolley' },
  { id: 'kitchen', name: 'Kitchen', window: 'wide', counter: 'sink' },
  { id: 'studio', name: 'Studio', window: 'grid', counter: 'bench' },
];

export const ROOM_SCENES = ROOM_LOOKS.map(roomSceneFor);

export function roomForDay(day: number) {
  return ROOM_SCENES[((day % ROOM_SCENES.length) + ROOM_SCENES.length) % ROOM_SCENES.length]!;
}

export function roomById(id: string | null | undefined) {
  return ROOM_SCENES.find((scene) => scene.variant === id) ?? null;
}
