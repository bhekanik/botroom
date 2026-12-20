import { WebhookGroup } from './WebhookGroup';
import { useId, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Group,
  Help,
  InlineError,
  Row,
  SectionTitle,
  StatusDot,
  destructiveButton,
  fieldClass,
  primaryButton,
  quietButton,
  useAction,
} from '@/forms';
import { cn } from '@/lib';
import { healthSampleCount } from '../tool-status';
import {
  appleHealthKey,
  configureAppleHealth,
  disconnectAppleHealth,
  revokeAppleHealthWebhook,
  rotateAppleHealthWebhook,
  useAppleHealthSettings,
  type AppleHealthSettings,
} from './apple-health-api';

const FOCUS_OPTIONS: readonly { value: AppleHealthSettings['fitnessFocus']; label: string }[] = [
  { value: 'general', label: 'Balanced fitness' },
  { value: 'endurance', label: 'Endurance' },
  { value: 'strength', label: 'Strength' },
  { value: 'longevity', label: 'Longevity and balance' },
];

const SEX_OPTIONS: readonly { value: string; label: string }[] = [
  { value: '', label: 'Not set' },
  { value: 'female', label: 'Female' },
  { value: 'male', label: 'Male' },
  { value: 'other', label: 'Other' },
];

function formatStamp(iso: string | null): string {
  if (!iso) return 'None yet';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return 'None yet';
  return dt.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function parseList(text: string): string[] {
  return text
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function AppleHealthSection() {
  const query = useAppleHealthSettings();
  const data = query.data;
  return (
    <div className="flex flex-col gap-7">
      <SectionTitle>Apple Health</SectionTitle>
      {data ? (
        <Loaded data={data} />
      ) : (
        <Group title="Your Apple Health">
          {query.isPending ? (
            <Row label="Apple Health" help="Checking…" />
          ) : (
            <Row label="Couldn’t load your Apple Health settings">
              <button type="button" className={quietButton} onClick={() => void query.refetch()}>
                Try again
              </button>
            </Row>
          )}
        </Group>
      )}
    </div>
  );
}

function Loaded({ data }: { data: AppleHealthSettings }) {
  const client = useQueryClient();
  const action = useAction();
  const [freshEndpoint, setFreshEndpoint] = useState<string | null>(null);
  const [removing, setRemoving] = useState<'disconnect' | 'delete' | null>(null);
  const busy = !!action.pending;
  const formKey = [
    data.fitnessFocus,
    data.birthYear ?? '',
    data.sex ?? '',
    data.sourcePriorityByMetric.sleep.join(','),
    data.sourcePriorityByMetric.steps.join(','),
    data.sourcePriorityByMetric.workouts.join(','),
  ].join('|');

  const onDisconnect = (deleteData: boolean) => {
    setRemoving(null);
    void action.run('disconnect', async () => {
      client.setQueryData(appleHealthKey, await disconnectAppleHealth({ deleteData }));
      setFreshEndpoint(null);
    });
  };

  return (
    <>
      <div className="flex flex-col gap-5">
        <SyncStatusGroup data={data} busy={busy} onDisconnect={setRemoving} />
        <WebhookGroup
          data={data}
          busy={busy}
          freshEndpoint={freshEndpoint}
          onRotate={() =>
            void action.run('rotate', async () => {
              const result = await rotateAppleHealthWebhook();
              setFreshEndpoint(result.endpointUrl);
              client.setQueryData(appleHealthKey, result.settings);
            })
          }
          onRevoke={() =>
            void action.run('revoke', async () => {
              client.setQueryData(appleHealthKey, await revokeAppleHealthWebhook());
              setFreshEndpoint(null);
            })
          }
        />
        <PreferencesGroup
          key={formKey}
          initialFocus={data.fitnessFocus}
          initialBirthYear={data.birthYear ? String(data.birthYear) : ''}
          initialSex={data.sex ?? ''}
          initialSleep={data.sourcePriorityByMetric.sleep.join(', ')}
          initialSteps={data.sourcePriorityByMetric.steps.join(', ')}
          initialWorkouts={data.sourcePriorityByMetric.workouts.join(', ')}
          busy={busy}
          saving={action.pending === 'config'}
          onSave={(payload) =>
            void action.run('config', async () =>
              client.setQueryData(appleHealthKey, await configureAppleHealth(payload)),
            )
          }
        />
        <Help>
          Your server stores the samples you share. Your bots can send relevant data to the services
          your server uses for fitness summaries. If two devices record the same activity, Botroom
          uses the priority order above to avoid counting it twice.
        </Help>
        <InlineError message={action.error} />
      </div>
      {removing && (
        <DisconnectDialog
          deleteOnly={removing === 'delete'}
          onClose={() => setRemoving(null)}
          onConfirm={onDisconnect}
        />
      )}
    </>
  );
}

function SyncStatusGroup({
  data,
  busy,
  onDisconnect,
}: {
  data: AppleHealthSettings;
  busy: boolean;
  onDisconnect: (action: 'disconnect' | 'delete') => void;
}) {
  const deleteOnly = !data.enabled && !data.webhook.configured && data.sync.totalSamples > 0;
  const statusHelp = !data.connected
    ? 'Not connected yet. Sync from the Botroom iPhone app or generate a push webhook for Health Auto Export.'
    : !data.enabled
      ? data.sync.totalSamples > 0
        ? `Sync is off. Your server has ${healthSampleCount(data.sync.totalSamples)}.`
        : 'Sync is off.'
      : data.sync.lastSyncAt
        ? `Last sync ${formatStamp(data.sync.lastSyncAt)} (${healthSampleCount(data.sync.totalSamples)}).`
        : 'Connected and waiting for your first health sync.';

  return (
    <Group title="Sync status">
      <Row
        label={
          <span className="flex items-center gap-2">
            <StatusDot tone={data.enabled ? 'online' : 'off'} />
            Apple Health
          </span>
        }
        help={statusHelp}
      >
        {data.connected && (
          <button
            type="button"
            className={destructiveButton}
            disabled={busy}
            onClick={() => onDisconnect(deleteOnly ? 'delete' : 'disconnect')}
          >
            {deleteOnly ? 'Delete synced data' : 'Disconnect'}
          </button>
        )}
      </Row>
      <Row label="Latest sleep" help={formatStamp(data.sync.latestSleepAt)} />
      <Row label="Latest HRV" help={formatStamp(data.sync.latestHrvAt)} />
      <Row label="Latest workout" help={formatStamp(data.sync.latestWorkoutAt)} />
      <Row
        label="Detected devices"
        help={
          data.sync.detectedSources.length
            ? data.sync.detectedSources.join(', ')
            : 'No devices synced yet'
        }
      />
    </Group>
  );
}

function PreferencesGroup({
  initialFocus,
  initialBirthYear,
  initialSex,
  initialSleep,
  initialSteps,
  initialWorkouts,
  busy,
  saving,
  onSave,
}: {
  initialFocus: AppleHealthSettings['fitnessFocus'];
  initialBirthYear: string;
  initialSex: string;
  initialSleep: string;
  initialSteps: string;
  initialWorkouts: string;
  busy: boolean;
  saving: boolean;
  onSave: (payload: Parameters<typeof configureAppleHealth>[0]) => void;
}) {
  const [fitnessFocus, setFitnessFocus] = useState(initialFocus);
  const [birthYear, setBirthYear] = useState(initialBirthYear);
  const [sex, setSex] = useState(initialSex);
  const [sleepPriority, setSleepPriority] = useState(initialSleep);
  const [stepsPriority, setStepsPriority] = useState(initialSteps);
  const [workoutsPriority, setWorkoutsPriority] = useState(initialWorkouts);
  const ids = {
    focus: useId(),
    birthYear: useId(),
    sex: useId(),
    sleep: useId(),
    steps: useId(),
    workouts: useId(),
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const parsedYear = birthYear.trim() ? Number.parseInt(birthYear.trim(), 10) : null;
    onSave({
      fitnessFocus,
      birthYear: parsedYear && Number.isFinite(parsedYear) ? parsedYear : null,
      sex: (sex || null) as AppleHealthSettings['sex'],
      sourcePriorityByMetric: {
        sleep: parseList(sleepPriority),
        vitals: parseList(sleepPriority),
        steps: parseList(stepsPriority),
        workouts: parseList(workoutsPriority),
      },
    });
  };

  return (
    <Group title="Coaching preferences and multi-device deduplication">
      <form onSubmit={handleSubmit} className="flex flex-col gap-4 px-4 py-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-1">
            <label htmlFor={ids.focus} className="text-sm text-muted-foreground">
              Fitness focus
            </label>
            <select
              id={ids.focus}
              value={fitnessFocus}
              onChange={(e) =>
                setFitnessFocus(e.target.value as AppleHealthSettings['fitnessFocus'])
              }
              className={fieldClass}
            >
              {FOCUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={ids.birthYear} className="text-sm text-muted-foreground">
              Birth year (for HR zones)
            </label>
            <input
              id={ids.birthYear}
              type="number"
              min={1920}
              max={2020}
              placeholder="Optional"
              value={birthYear}
              onChange={(e) => setBirthYear(e.target.value)}
              className={fieldClass}
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={ids.sex} className="text-sm text-muted-foreground">
              HRmax formula profile
            </label>
            <select
              id={ids.sex}
              value={sex}
              onChange={(e) => setSex(e.target.value)}
              className={fieldClass}
            >
              {SEX_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-1">
            <label htmlFor={ids.sleep} className="text-sm text-muted-foreground">
              Sleep and vitals priority
            </label>
            <input
              id={ids.sleep}
              type="text"
              value={sleepPriority}
              onChange={(e) => setSleepPriority(e.target.value)}
              placeholder="fitbit, apple"
              className={fieldClass}
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={ids.steps} className="text-sm text-muted-foreground">
              Steps and energy priority
            </label>
            <input
              id={ids.steps}
              type="text"
              value={stepsPriority}
              onChange={(e) => setStepsPriority(e.target.value)}
              placeholder="apple, garmin, fitbit, strava"
              className={fieldClass}
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={ids.workouts} className="text-sm text-muted-foreground">
              Workouts priority
            </label>
            <input
              id={ids.workouts}
              type="text"
              value={workoutsPriority}
              onChange={(e) => setWorkoutsPriority(e.target.value)}
              placeholder="garmin, apple, fitbit, strava"
              className={fieldClass}
            />
          </div>
        </div>

        <button type="submit" className={cn(primaryButton, 'h-9 w-fit')} disabled={busy}>
          {saving ? 'Saving…' : 'Save preferences'}
        </button>
      </form>
    </Group>
  );
}

function DisconnectDialog({
  deleteOnly,
  onClose,
  onConfirm,
}: {
  deleteOnly: boolean;
  onClose: () => void;
  onConfirm: (deleteData: boolean) => void;
}) {
  const [deleteData, setDeleteData] = useState(false);
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {deleteOnly ? 'Delete synced Apple Health data?' : 'Disconnect Apple Health?'}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {deleteOnly
              ? 'This deletes Apple Health samples, history and preferences from your server. Your records in Apple Health and past conversations stay intact.'
              : 'This stops syncing and revokes your upload link. Your server keeps your samples unless you choose to delete them.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {!deleteOnly && (
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input
              type="checkbox"
              checked={deleteData}
              onChange={(e) => setDeleteData(e.target.checked)}
            />
            Also delete Apple Health samples, history and preferences from this server
          </label>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => onConfirm(deleteOnly || deleteData)}
          >
            {deleteOnly
              ? 'Delete synced data'
              : deleteData
                ? 'Disconnect and delete data'
                : 'Disconnect'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
