import { useWorkspace } from '@/workspace-context';
import { useToast } from '@/components';
import {
  viewerIsOwner,
  setModelSetting,
  undoModelSetting,
  fallbackState,
  modelSettings,
  modelValue,
  splitModelValue,
  type Elsewhere,
  type ModelJob,
  type ModelSettings,
} from '@/data';
import { ModelCombobox, modelEntries } from '@/models';
import { Group, Help, InlineError, Row, SectionHeading } from '@/forms';
import { useAction } from '@/forms';
import { AllBotsModel } from './AllBotsModel';
import { BackgroundRows } from './BackgroundModels';
import { FallbackHelp, FallbackRows, useFallback } from './FallbackModels';

const FALLBACK = '__fallback__';

const JOBS: Array<{ job: ModelJob; label: string; help: string; fallback: string }> = [
  {
    job: 'new_bot',
    label: 'New bots',
    help: 'The conversation model a new bot starts with. Existing bots keep theirs.',
    fallback: 'Built-in default',
  },
];

export function DefaultModels() {
  const { state } = useWorkspace();
  const settings = modelSettings(state);
  const fallback = useFallback();
  const owner = viewerIsOwner(state);
  return (
    <div className="flex flex-col gap-2">
      <SectionHeading
        title="Default models"
        help="Which model each job uses when you have not chosen one."
      />
      <Group>
        {settings &&
          JOBS.map((entry) => (
            <JobRow key={entry.job} {...entry} settings={settings} owner={owner} />
          ))}
        {settings && <AllBotsModel settings={settings} />}
        <BackgroundRows />
        {fallback && <FallbackRows fallback={fallback} />}
      </Group>
      {!owner && <Help>Only the workspace owner can change the new-bot model.</Help>}
      {fallback && <FallbackHelp fallback={fallback} />}
    </div>
  );
}

function Using({ children }: { children: string }) {
  return <span className="mt-0.5 block text-foreground/80">Using: {children}</span>;
}

function willUse(elsewhere: Elsewhere): string {
  return elsewhere === 'route'
    ? ' It will use the same model elsewhere.'
    : elsewhere === 'list'
      ? ' It will use your fallback list.'
      : '';
}

function IfItFails() {
  const { state } = useWorkspace();
  const sameModel = fallbackState(state)?.sameModel?.enabled ?? false;
  return (
    <span className="mt-0.5 block">
      If it fails:{' '}
      {sameModel ? 'same model elsewhere, then your fallback list' : 'your fallback list'}
    </span>
  );
}

function JobRow({
  job,
  label,
  help,
  fallback,
  settings,
  owner,
}: {
  job: ModelJob;
  label: string;
  help: string;
  fallback: string;
  settings: ModelSettings;
  owner: boolean;
}) {
  const { state, refresh } = useWorkspace();
  const toast = useToast();
  const action = useAction();
  const entry = settings.jobs[job];
  const entries = modelEntries(state.models, {
    current: [entry.chosen],
    scope: 'workspace',
    strongFirst: job === 'new_bot',
    orchestrator: job === 'new_bot',
  });
  const selected = entry.chosen ? modelValue(entry.chosen.provider, entry.chosen.model) : FALLBACK;
  const shown = entry.unavailable ? null : selected;

  const save = (value: string) =>
    action.run(job, async () => {
      const result = await setModelSetting(job, {
        value: value === FALLBACK ? null : splitModelValue(value),
        expectedRevision: entry.revision,
      });
      await refresh();
      const id = result.revision;
      toast.show(
        `${label} model changed`,
        typeof id === 'number'
          ? {
              label: 'Undo',
              run: () => {
                void undoModelSetting(job, { id, expectedRevision: id }).then(
                  () => refresh(),
                  () => toast.show('A newer change exists; undo skipped'),
                );
              },
            }
          : undefined,
      );
    });

  return (
    <>
      <Row
        label={label}
        help={
          job === 'new_bot' && entry.elsewhere === 'route' ? (
            <span>
              The subscription is unavailable. New bots keep the selected model and use its
              alternate provider.
            </span>
          ) : entry.unavailable ? (
            <span className="text-destructive">
              {label}’s model isn’t available.{willUse(entry.elsewhere)}
              {owner ? ' Choose another here.' : ''}
            </span>
          ) : (
            <>
              {help}
              <Using>{entry.model?.name ?? 'no model available'}</Using>
              {job !== 'new_bot' &&
                (entry.elsewhere ? (
                  <span className="mt-0.5 block">{willUse(entry.elsewhere).trim()}</span>
                ) : (
                  <IfItFails />
                ))}
            </>
          )
        }
      >
        <ModelCombobox
          label={`${label} model`}
          entries={entries}
          specials={[{ value: FALLBACK, label: fallback }]}
          value={shown}
          placeholder="Choose a model"
          disabled={!owner || !!action.pending}
          onSelect={(value) => void save(value)}
        />
      </Row>
      <InlineError message={action.error} className="px-4 pb-3" />
    </>
  );
}
