import { useState } from 'react';
import {
  age,
  arrivalKind,
  deleteSchedule,
  describeArrival,
  enableSchedule,
  everyWords,
  standingChoices,
  standingList,
  standingOf,
  undoFailure,
  undoPreference,
} from '@/data';
import type { Schedule } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { useToast } from '@/components';
import { useAction, Row } from '@/forms';
import { Button } from '@/components/ui/button';
import { StandingEditor } from './StandingEditor';

export function WatchRow({ schedule }: { schedule: Schedule }) {
  const { refresh } = useWorkspace();
  const toast = useToast();
  const action = useAction();
  const [editing, setEditing] = useState(false);
  const standing = standingOf(schedule.spec);
  const changeable = standingChoices(schedule.spec.source?.tool).length > 0;
  const { enabled, runsAsYou: canChange } = schedule;
  return (
    <Row
      label={arrivalKind(schedule.spec)}
      help={`${describeArrival(schedule.spec)} · ${enabled ? everyWords(schedule.spec.everyMinutes).toLowerCase() : 'Paused'}`}
      below={
        <>
          <WatchHealth schedule={schedule} />
          {changeable && !editing && (
            <p className="text-sm text-muted-foreground">
              {standing.length ? `Does on its own: ${standingList(standing)}` : 'Only reads'}
            </p>
          )}
          {canChange && editing && (
            <StandingEditor schedule={schedule} onClose={() => setEditing(false)} />
          )}
          {canChange && !editing && (
            <div className="mt-2 flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={action.pending !== null}
                onClick={() =>
                  void action.run('pause', async () => {
                    await enableSchedule(schedule.id, !enabled);
                    await refresh();
                  })
                }
              >
                {action.pending === 'pause'
                  ? enabled
                    ? 'Pausing…'
                    : 'Resuming…'
                  : enabled
                    ? 'Pause'
                    : 'Resume'}
              </Button>
              {changeable && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={action.pending !== null}
                  onClick={() => setEditing(true)}
                >
                  Change
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                disabled={action.pending !== null}
                onClick={() =>
                  void action.run('remove', async () => {
                    const result = await deleteSchedule(schedule.id);
                    await refresh();
                    const auditId = result.auditId;
                    toast.show(
                      'Watch removed',
                      typeof auditId === 'number'
                        ? {
                            label: 'Undo',
                            run: () => {
                              void undoPreference({
                                botId: schedule.botId,
                                id: auditId,
                                expectedRevision: auditId,
                              }).then(
                                () => refresh(),
                                (error) => {
                                  toast.show(undoFailure(error));
                                  void refresh();
                                },
                              );
                            },
                          }
                        : undefined,
                    );
                  })
                }
              >
                {action.pending === 'remove' ? 'Removing…' : 'Remove'}
              </Button>
            </div>
          )}
          {action.error && (
            <p role="alert" className="text-sm text-destructive">
              {action.error}
            </p>
          )}
        </>
      }
    />
  );
}

function WatchHealth({ schedule }: { schedule: Schedule }) {
  const { enabled, watchProblem, watchLastArrival } = schedule;
  const arrived = watchLastArrival
    ? `Last arrival ${age(watchLastArrival)}`
    : 'Nothing has arrived yet';
  if (!enabled) return null;
  return (
    <>
      <p className="text-sm text-muted-foreground">{arrived}</p>
      {watchProblem && (
        <p role="status" className="text-sm text-muted-foreground">
          Could not check this source. The watch will try again without skipping anything.
        </p>
      )}
    </>
  );
}
