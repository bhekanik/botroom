import { Suspense, useSyncExternalStore } from 'react';
import { PlayerBar } from './lazy';
import { playerActivity } from './player-activity';

export function PlayerBarSlot({
  docked = 'above-composer',
}: {
  docked?: 'above-composer' | 'bottom';
}) {
  const active = useSyncExternalStore(playerActivity.subscribe, playerActivity.snapshot);
  if (!active) return null;
  return (
    <Suspense fallback={null}>
      <PlayerBar docked={docked} />
    </Suspense>
  );
}
