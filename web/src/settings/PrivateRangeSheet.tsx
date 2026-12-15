import { useId, useState } from 'react';
import { setBotComputerPrivateRange, type Bot } from '@/data';
import { Button } from '@/components/ui/button';
import {
  Choose,
  Field,
  inputClass,
  PanelSheet,
  Problem,
  useBusyAction as useAction,
} from '@/forms';

const DAY = 86_400_000;
const ENDS = [
  { value: '1', label: 'Tomorrow' },
  { value: '7', label: 'In a week' },
  { value: '30', label: 'In 30 days' },
] as const;

export function PrivateRangeSheet({
  bot,
  open,
  onOpenChange,
  onSaved,
}: {
  bot: Bot;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const save = useAction();
  const [cidr, setCidr] = useState('');
  const [reason, setReason] = useState('');
  const [days, setDays] = useState<string>('7');
  const ids = { range: useId(), reason: useId(), ends: useId() };

  const handleOpenChange = (next: boolean) => {
    if (save.busy) return;
    if (!next) {
      setCidr('');
      setReason('');
      setDays('7');
      save.setProblem('');
    }
    onOpenChange(next);
  };

  const submit = async () => {
    const done = await save.run(() =>
      setBotComputerPrivateRange(bot.id, {
        cidr: cidr.trim(),
        reason: reason.trim(),
        expiresAt: Date.now() + Number(days) * DAY,
      }).then(() => true),
    );
    if (!done) return;
    handleOpenChange(false);
    onSaved();
  };

  return (
    <PanelSheet
      open={open}
      onOpenChange={handleOpenChange}
      onSubmit={() => {
        void submit();
      }}
      title="Open one private range"
      description={`${bot.name}’s computer can reach this range on your network until it ends. Each connection to it is listed in Settings → Safety.`}
      footer={
        <>
          <Button
            type="button"
            variant="ghost"
            disabled={save.busy}
            onClick={() => handleOpenChange(false)}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={save.busy || !cidr.trim() || !reason.trim()}>
            {save.busy ? 'Opening…' : 'Open range'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field
          label="Range"
          htmlFor={ids.range}
          hint="One range in your home network or tailnet, such as 192.168.1.0/24. No wider than /16."
        >
          <input
            id={ids.range}
            value={cidr}
            onChange={(event) => setCidr(event.target.value)}
            placeholder="192.168.1.0/24"
            autoComplete="off"
            spellCheck={false}
            inputMode="decimal"
            className={inputClass}
          />
        </Field>
        <Field label="Why" htmlFor={ids.reason}>
          <input
            id={ids.reason}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Back up the NAS"
            maxLength={200}
            className={inputClass}
          />
        </Field>
        <Field label="Ends" htmlFor={ids.ends}>
          <Choose id={ids.ends} label="Ends" value={days} options={ENDS} onChange={setDays} />
        </Field>
        <Problem>{save.problem}</Problem>
      </div>
    </PanelSheet>
  );
}
