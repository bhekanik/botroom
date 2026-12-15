import { useWorkspace } from '@/workspace-context';
import {
  fallbackState,
  backgroundModels,
  modelValue,
  type BackgroundEntry,
  type BackgroundJob,
} from '@/data';
import { ModelCombobox, modelEntries, type ModelEntry } from '@/models';
import { BackgroundHelp } from './BackgroundHelp';
import { KeyHelp } from './KeyHelp';
import { AUTOMATIC, OFF, useSaveBackgroundModel } from './use-save-background-model';
import { InlineError, Row } from '@/forms';

const OPENROUTER_KEYS = 'https://openrouter.ai/keys';
const INCLUDED_REASON = 'Needs your own ChatGPT sign-in';

const JOBS: Array<{ job: BackgroundJob; label: string; help: string }> = [
  {
    job: 'dream',
    label: 'Dreaming',
    help: 'Learns from your conversations in the background and writes their recaps.',
  },
  {
    job: 'understanding',
    label: 'Preparing requests',
    help: 'The model you choose reads each request and recent context before your chat model starts, so replies start several seconds later. Its brief is advisory; your words stay authoritative.',
  },
];

function skipReason(entry: BackgroundEntry, chosen: ModelEntry | undefined): string | null {
  if (entry.skip === 'overall_cap') return 'Over your overall monthly limit';
  if (entry.skip === 'cap') return 'Over your monthly OpenRouter limit';
  if (chosen?.disabled) return chosen.disabled;
  if (entry.skip === 'no_key') return 'Your OpenRouter key isn’t set up';
  if (entry.skip === 'not_offered') return 'This model isn’t offered to you now';
  return null;
}

export function BackgroundRows() {
  const { state } = useWorkspace();
  const background = backgroundModels(state);
  if (!background) return null;
  return (
    <>
      {JOBS.filter((item) => background[item.job]).map((item) => (
        <BackgroundRow
          key={item.job}
          {...item}
          entry={background[item.job]!}
          subscription={background.subscription}
        />
      ))}
      {JOBS.filter((item) => background[item.job]).some(
        (item) => !background[item.job]!.model && !isOff(item.job, background[item.job]!),
      ) && (
        <div className="px-4 py-3">
          <KeyHelp
            url={OPENROUTER_KEYS}
            steps={[
              'Sign in to OpenRouter and open Keys.',
              'Choose Create Key, name it Botroom, and copy it. It starts sk-or-.',
              'Paste it under OpenRouter above, then choose a model here.',
            ]}
            cost="You pay each model’s price per token from your own credits."
          />
        </div>
      )}
    </>
  );
}

const isOff = (job: BackgroundJob, entry: BackgroundEntry) =>
  job === 'understanding' && !entry.chosen;

function shownValue(entry: BackgroundEntry, chosen: ModelEntry | undefined): string | null {
  if (!entry.chosen) return AUTOMATIC;
  return chosen && chosen.group !== 'unavailable' ? chosen.value : null;
}

function BackgroundRow({
  job,
  label,
  help,
  entry,
  subscription,
}: {
  job: BackgroundJob;
  label: string;
  help: string;
  entry: BackgroundEntry;
  subscription: boolean;
}) {
  const { state } = useWorkspace();
  const { action, save } = useSaveBackgroundModel(job, label, entry);
  const entries = modelEntries(state.models, {
    current: [entry.chosen],
    includedReason: subscription ? null : INCLUDED_REASON,
  });
  const chosenValue = entry.chosen ? modelValue(entry.chosen.provider, entry.chosen.model) : null;
  const chosen = entries.find((e) => e.value === chosenValue);
  const off = isOff(job, entry);
  const value = off ? OFF : shownValue(entry, chosen);
  const sameModel = fallbackState(state)?.sameModel?.enabled ?? false;
  const reason = skipReason(entry, chosen);

  return (
    <>
      <Row
        label={label}
        help={
          <BackgroundHelp
            label={label}
            help={help}
            entry={entry}
            off={off}
            reason={reason}
            sameModel={sameModel}
          />
        }
      >
        <ModelCombobox
          label={`${label} model`}
          entries={entries}
          specials={
            job === 'understanding'
              ? [{ value: OFF, label: 'Off' }]
              : [{ value: AUTOMATIC, label: 'Automatic' }]
          }
          value={value}
          placeholder="Choose a model"
          disabled={!!action.pending}
          onSelect={(next) => void save(next)}
        />
      </Row>
      <InlineError message={action.error} className="px-4 pb-3" />
    </>
  );
}
