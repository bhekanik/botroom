import { roomSceneFor } from './room';
import { ROOM_LOOKS, roomIndex } from './room-look';

export const ROOM_SCENES = ROOM_LOOKS.map(roomSceneFor);

export function roomForDay(day: number) {
  return ROOM_SCENES[roomIndex(day)]!;
}

export function roomById(id: string | null | undefined) {
  return ROOM_SCENES.find((scene) => scene.variant === id) ?? null;
}
