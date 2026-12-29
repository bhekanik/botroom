import { Suspense, useSyncExternalStore } from 'react';
import { ComposerExpansion } from '@/components';
import { PlayerBar } from './lazy';
import { playerActivity } from './player-activity';

export function PlayerBarSlot({
  docked = 'above-composer',
}: {
  docked?: 'above-composer' | 'bottom';
}) {
  const now = useSyncExternalStore(playerActivity.subscribe, playerActivity.snapshot);
  return (
    <Suspense fallback={null}>
      <ComposerExpansion>{now && <PlayerBar now={now} docked={docked} />}</ComposerExpansion>
    </Suspense>
  );
}
