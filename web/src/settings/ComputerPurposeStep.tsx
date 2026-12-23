import type { ReactNode } from 'react';
import { Laptop, Server } from 'lucide-react';
import { Help } from '@/forms';
import { EnrollmentAccess, type AccessLevel } from '@/trust';
import { StepButtons } from './ComputerStepButtons';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldTitle,
} from '@/components/ui/field';

function PurposeCard({
  on,
  onChange,
  icon: Icon,
  title,
  children,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
  icon: typeof Laptop;
  title: string;
  children: ReactNode;
}) {
  return (
    <FieldLabel>
      <Field orientation="horizontal">
        <Icon aria-hidden className="size-5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
        <FieldContent>
          <FieldTitle>{title}</FieldTitle>
          <FieldDescription>{children}</FieldDescription>
        </FieldContent>
        <Checkbox checked={on} onCheckedChange={(checked) => onChange(checked === true)} />
      </Field>
    </FieldLabel>
  );
}

export function Purpose({
  myThings,
  hostComputers,
  onMyThings,
  onHostComputers,
  access,
  onAccess,
  onNext,
}: {
  myThings: boolean;
  hostComputers: boolean;
  onMyThings: (on: boolean) => void;
  onHostComputers: (on: boolean) => void;
  access: AccessLevel;
  onAccess: (level: AccessLevel) => void;
  onNext: () => void;
}) {
  return (
    <div className="flex flex-col gap-6">
      <h3 className="text-lg font-semibold">
        What should this computer do?{' '}
        <span className="text-sm font-normal text-muted-foreground">Choose one or both</span>
      </h3>
      <div className="grid gap-3">
        <PurposeCard
          on={myThings}
          onChange={onMyThings}
          icon={Laptop}
          title="Let bots work on my things here"
        >
          Folders you choose, the tools you’ve installed, and your Claude Code or Codex. You approve
          what they do.
        </PurposeCard>
        <PurposeCard
          on={hostComputers}
          onChange={onHostComputers}
          icon={Server}
          title="Give bots their own computers here"
        >
          Each bot gets a sealed computer with its own browser. It can’t see your files. Best on a
          machine that’s usually on and idle.
        </PurposeCard>
      </div>
      {myThings && <EnrollmentAccess value={access} onChange={onAccess} />}
      {hostComputers && (
        <Help>
          Bot computers run here only when this Botroom is set to use your computers for them, with
          a usage budget.
        </Help>
      )}
      <StepButtons
        onNext={onNext}
        disabled={!myThings && !hostComputers}
        hint={!myThings && !hostComputers ? 'Choose at least one.' : undefined}
      />
    </div>
  );
}
