import { useState } from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/lib';
import { useWorkspace } from '@/workspace-context';
import { SubPageHeader } from '@/forms';
import { type AccessLevel } from '@/trust';
import { BotsStep } from './ComputerBotsStep';
import { Command } from './ComputerPairingCommand';
import { Purpose } from './ComputerPurposeStep';
import { ThingsStep } from './ComputerThingsStep';
import { useComputerThings } from './use-computer-choices';

type Step = 'purpose' | 'things' | 'bots' | 'command';

export function AddComputer({ onDone }: { onDone: () => void }) {
  const { state } = useWorkspace();
  const [step, setStep] = useState<Step>('purpose');
  const [myThings, setMyThings] = useState(true);
  const [access, setAccess] = useState<AccessLevel>('ask');
  const [hostComputers, setHostComputers] = useState(false);
  const [allBots, setAllBots] = useState(true);
  const [chosen, setChosen] = useState<string[]>([]);
  const { things, change, invalid, generated, capabilities, chosenCount } = useComputerThings(
    myThings,
    hostComputers,
  );

  const known = new Set(state.bots.map((bot) => bot.id));
  const botIds = !myThings || allBots ? ['*'] : chosen.filter((id) => known.has(id));
  const steps = STEPS.filter((s) => myThings || (s.id !== 'things' && s.id !== 'bots'));

  return (
    <div className="flex flex-col gap-6">
      <SubPageHeader title="Add a computer" backLabel="Computers" onBack={onDone} />
      <Progress step={step} steps={steps} />
      {step === 'purpose' && (
        <Purpose
          myThings={myThings}
          hostComputers={hostComputers}
          onMyThings={setMyThings}
          onHostComputers={setHostComputers}
          access={access}
          onAccess={setAccess}
          onNext={() => setStep(myThings ? 'things' : 'command')}
        />
      )}
      {step === 'things' && (
        <ThingsStep
          things={things}
          generated={generated}
          invalid={invalid}
          thingsChosen={access !== 'off' || chosenCount > 0}
          onChange={change}
          onBack={() => setStep('purpose')}
          onNext={() => setStep('bots')}
        />
      )}
      {step === 'bots' && (
        <BotsStep
          allBots={allBots}
          chosen={chosen}
          canContinue={botIds.length > 0}
          onAllBots={setAllBots}
          onChosen={setChosen}
          onBack={() => setStep('things')}
          onNext={() => setStep('command')}
        />
      )}
      {step === 'command' && (
        <Command
          capabilities={capabilities}
          botIds={botIds}
          hosting={hostComputers}
          access={myThings ? access : 'off'}
          onBack={() => setStep(myThings ? 'bots' : 'purpose')}
          onDone={onDone}
        />
      )}
    </div>
  );
}

const STEPS: { id: Step; label: string }[] = [
  { id: 'purpose', label: 'Purpose' },
  { id: 'things', label: 'What it may use' },
  { id: 'bots', label: 'Bots' },
  { id: 'command', label: 'Connect' },
];

function Progress({ step, steps }: { step: Step; steps: typeof STEPS }) {
  const at = steps.findIndex((s) => s.id === step);
  return (
    <ol aria-label="Steps" className="flex items-center gap-2 text-sm">
      {steps.map((s, index) => (
        <li
          key={s.id}
          aria-current={index === at ? 'step' : undefined}
          className={cn(
            'flex items-center gap-2',
            index <= at ? 'text-foreground' : 'text-muted-foreground',
          )}
        >
          {index > 0 && <span aria-hidden className="h-px w-4 bg-border" />}
          <span
            className={cn(
              'flex size-5 items-center justify-center rounded-full text-xs tabular',
              index < at
                ? 'bg-primary text-primary-foreground'
                : index === at
                  ? 'ring-1 ring-foreground'
                  : 'ring-1 ring-input',
            )}
          >
            {index < at ? <Check className="size-3" strokeWidth={2.5} /> : index + 1}
          </span>
          <span className={cn(index !== at && 'max-sm:hidden')}>{s.label}</span>
        </li>
      ))}
    </ol>
  );
}
