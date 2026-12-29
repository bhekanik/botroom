const ROOM_STORAGE_KEY = 'botroom.home.room';

export function readStoredRoom(): string | null {
  try {
    return window.sessionStorage.getItem(ROOM_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function writeStoredRoom(id: string) {
  try {
    window.sessionStorage.setItem(ROOM_STORAGE_KEY, id);
  } catch {}
}
