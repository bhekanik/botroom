import { useEffect, useRef } from 'react';
import { scheduleDescription, scheduleTitle, specZone, type Schedule } from '@/data';
import { DismissButton } from '@/components';
import { Switch } from '@/components/ui/switch';
import { TextAction } from '../rows';
import { EndingNote } from '../EndingNote';
import { useScheduleSwitch, type ScheduleFailure } from './use-schedule-switch';
import { Button } from '@/components/ui/button';
import { Item } from '@/components/ui/item';

function nextRunLabel(schedule: Schedule): string {
  if (!schedule.nextDue) return '';
  return new Date(schedule.nextDue).toLocaleString(undefined, {
    timeZone: specZone(schedule.spec) ?? undefined,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function scheduleStatus(schedule: Schedule, enabled: boolean): string {
  if (!enabled) return ' · Paused';
  if (schedule.suppressedBy) return ' · Stopped';
  const next = nextRunLabel(schedule);
  return next ? ` · Next ${next}` : '';
}

export function ScheduleRow({
  schedule,
  zone,
  botName,
  onEdit,
}: {
  schedule: Schedule;
  zone: string | null;
  botName: string;
  onEdit: () => void;
}) {
  const control = useScheduleSwitch(schedule);
  const busy = control.toggling || control.running || control.rescheduling;
  const label = scheduleTitle(schedule.prompt).slice(0, 60);
  const canReschedule =
    schedule.runsAsYou && control.enabled && schedule.spec.type !== 'arrival_watch';
  return (
    <div data-schedule={schedule.id}>
      <Item>
        <Button
          onClick={onEdit}
          aria-label={`Edit “${label}”`}
          variant="row"
          className="-my-1 -ml-1.5 min-w-0 flex-1 flex-col items-stretch gap-0.5 rounded-md px-1.5 py-1"
        >
          <span className="truncate text-base">
            {scheduleTitle(schedule.prompt) || 'Scheduled task'}
          </span>
          <span className="truncate text-sm text-muted-foreground">{`${scheduleDescription(schedule.spec, zone)}${scheduleStatus(schedule, control.enabled)}`}</span>
        </Button>
        {schedule.runsAsYou && schedule.spec.type !== 'arrival_watch' && (
          <TextAction disabled={busy} onClick={control.runNow} aria-label={`Run “${label}” now`}>
            Run now
          </TextAction>
        )}
        <Switch
          checked={control.enabled}
          disabled={busy}
          onCheckedChange={(value) => void control.toggle(value)}
          aria-label={`${control.enabled ? 'Pause' : 'Resume'} “${label}”`}
        />
      </Item>
      {canReschedule && (
        <div className="flex flex-wrap items-center gap-3 px-3.5 pb-2 text-xs text-muted-foreground">
          <span>Snooze:</span>
          {([15, 30, 60] as const).map((minutes) => (
            <TextAction
              key={minutes}
              disabled={busy}
              onClick={() => control.snooze(minutes)}
              aria-label={`Snooze “${label}” for ${minutes} minutes`}
            >
              {minutes === 60 ? '1h' : `${minutes}m`}
            </TextAction>
          ))}
          <span aria-hidden className="text-border">
            ·
          </span>
          <TextAction
            disabled={busy}
            onClick={control.skipNext}
            aria-label={`Skip next run of “${label}”`}
          >
            Skip next
          </TextAction>
        </div>
      )}
      <ScheduleNotes schedule={schedule} botName={botName} />
      {control.failure && (
        <Failure
          failure={control.failure}
          retryDisabled={control.toggling}
          onRetry={(next) => void control.toggle(next)}
          onDismiss={control.dismissFailure}
        />
      )}
    </div>
  );
}

function ScheduleNotes({ schedule, botName }: { schedule: Schedule; botName: string }) {
  return (
    <>
      {schedule.suppressedBy && (
        <p className="px-3.5 pb-2.5 text-sm text-muted-foreground">
          {schedule.suppressedBy.text
            ? `Your rule “${schedule.suppressedBy.text}” stops this schedule. Ask ${botName} to forget it to run this again.`
            : `A rule stops this schedule. Ask ${botName} to forget it to run this again.`}
        </p>
      )}
      {schedule.ending && (
        <div className="px-3.5 pb-2.5">
          <EndingNote ending={schedule.ending} />
        </div>
      )}
    </>
  );
}

function Failure({
  failure,
  retryDisabled,
  onRetry,
  onDismiss,
}: {
  failure: ScheduleFailure;
  retryDisabled: boolean;
  onRetry: (next: boolean) => void;
  onDismiss: () => void;
}) {
  const shown = useRef<HTMLDivElement>(null);
  useEffect(() => {
    shown.current?.scrollIntoView({ block: 'nearest' });
  }, [failure]);
  if (failure.kind === 'run')
    return (
      <div
        ref={shown}
        role="alert"
        className="flex items-center gap-3 px-3.5 pb-2.5 text-sm text-destructive"
      >
        <span className="min-w-0 flex-1">{failure.message}</span>
        <DismissButton label="Dismiss this problem" onClick={onDismiss} />
      </div>
    );
  return (
    <div
      ref={shown}
      role="alert"
      className="flex items-center gap-3 px-3.5 pb-2.5 text-sm text-destructive"
    >
      <span className="min-w-0 flex-1">{`Couldn’t ${failure.next ? 'resume' : 'pause'} this schedule.`}</span>
      {failure.reason && <span className="min-w-0">{failure.reason}</span>}
      <TextAction disabled={retryDisabled} onClick={() => onRetry(failure.next)}>
        Try again
      </TextAction>
      <DismissButton label="Dismiss this problem" onClick={onDismiss} />
    </div>
  );
}
