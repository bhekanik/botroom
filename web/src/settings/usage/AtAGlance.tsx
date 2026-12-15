import { monthLabel, unreportedNote, type Usage } from '@/data';
import { Help } from '@/forms';
import { ComputerTimeTile } from './ComputerTimeTile';
import { SpentTile } from './SpentTile';
import { SubscriptionTile } from './SubscriptionTile';
import { WorkspaceLine } from './WorkspaceLine';

export function AtAGlance({ usage }: { usage: Usage }) {
  const isCurrent = usage.month === usage.currentMonth;
  const unreported = unreportedNote(usage.plans);
  return (
    <section
      aria-label={isCurrent ? 'This month at a glance' : `${monthLabel(usage.month)} at a glance`}
      className="flex flex-col gap-2"
    >
      <div className="grid gap-2 sm:grid-cols-3">
        <SpentTile usage={usage} />
        <SubscriptionTile usage={usage} />
        <ComputerTimeTile usage={usage} />
      </div>
      {unreported && <Help>{unreported}, so those sessions count without tokens.</Help>}
      <WorkspaceLine usage={usage} />
    </section>
  );
}
