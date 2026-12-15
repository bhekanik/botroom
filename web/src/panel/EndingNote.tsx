import type { Ending } from '@/data';
import { providerName } from '@/models';
import { ReasonStepNote } from '@/forms';
import { endingSentence, endingStep } from '../../../contracts/display/delivery-ending.ts';

import { endingTime } from './ending-time';

export function EndingNote({
  ending,
}: {
  ending: Pick<Ending, 'outcome' | 'reasonCode' | 'failure' | 'provider' | 'at'>;
}) {
  const provider = ending.provider ? providerName(ending.provider) : undefined;
  const step = endingStep(ending);
  return (
    <div className="flex flex-col gap-1 pt-1 text-sm">
      <p className={ending.outcome === 'unknown' ? 'text-muted-foreground' : 'text-destructive'}>
        {[endingSentence(ending, provider), endingTime(ending.at)].filter(Boolean).join(' · ')}
      </p>
      {step && <ReasonStepNote step={step} />}
    </div>
  );
}
