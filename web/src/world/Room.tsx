import { Activity, Suspense, useState, type CSSProperties } from 'react';
import { cn } from '@/lib';
import { Home } from './lazy';
import { readStoredRoom } from './room-choice';
import { ROOM_PLATES } from './scenes/room-assets';
import { ROOM_LOOKS, roomIndex } from './scenes/room-look';
import { useDaylight } from './use-daylight';
import './room-loading.css';

export function Room({ visible, compact = false }: { visible: boolean; compact?: boolean }) {
  const [visited, setVisited] = useState(visible);
  if (!visited && !visible) return null;
  if (!visited) setVisited(true);
  return (
    <Activity mode={visible ? 'visible' : 'hidden'}>
      <RoomSurface compact={compact} />
    </Activity>
  );
}

function RoomSurface({ compact }: { compact: boolean }) {
  const daylight = useDaylight();
  const [initialRoom] = useState(readStoredRoom);
  const light: CSSProperties & { '--room-light': number } = { '--room-light': daylight.sky.light };
  return (
    <div className={cn('relative isolate min-h-0', compact ? 'h-[40dvh] shrink-0' : 'flex-1')}>
      <Suspense fallback={<RoomPictures id={initialRoom} day={daylight.day} />}>
        <Home compact={compact} daylight={daylight} initialRoom={initialRoom} />
      </Suspense>
      <div aria-hidden="true" className="room-loading" style={light} />
    </div>
  );
}

function RoomPictures({ id, day }: { id: string | null; day: number }) {
  const room = ROOM_LOOKS.find((entry) => entry.id === id) ?? ROOM_LOOKS[roomIndex(day)]!;
  const plate = ROOM_PLATES[room.id]!;
  return (
    <>
      <link rel="preload" as="image" href={plate.day} />
      <link rel="preload" as="image" href={plate.night} />
    </>
  );
}
