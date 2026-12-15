import { useState } from 'react';
import { useWorkspace } from '@/workspace-context';
import { Group, InlineError, Row, quietButton, useAction } from '@/forms';
import { DreamAllResults } from './DreamAllResults';
import { NightlyEditor } from './NightlyEditor';
import { runHeadline, useDreamAll, useOpenReport } from './dream-all';

export function DreamingSettings() {
  const { run, active, nightly, busy, problem, start, stop } = useDreamAll();
  const { state } = useWorkspace();
  const openReport = useOpenReport();
  const act = useAction();
  const [editing, setEditing] = useState(false);
  const [showResults, setShowResults] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <Group title="Dreaming">
        <DreamAllControl
          active={active}
          busy={busy}
          empty={state.bots.length === 0}
          start={start}
          stop={stop}
        />
        <Row label="Nightly for all bots" help={nightlyStatus(nightly, state.bots.length)}>
          <button
            type="button"
            className={quietButton}
            aria-expanded={editing}
            onClick={() => {
              if (!editing) act.setError(null);
              setEditing(!editing);
            }}
          >
            {editing ? 'Close' : nightly && nightly.enabled > 0 ? 'Change' : 'Set up'}
          </button>
        </Row>
        {editing && (
          <NightlyEditor
            startTime={nightly?.time}
            enabled={(nightly?.enabled ?? 0) > 0}
            act={act}
            onClose={() => setEditing(false)}
          />
        )}
        {run && (
          <Row label="Last run" help={runHeadline(run)}>
            <button
              type="button"
              className={quietButton}
              aria-expanded={showResults}
              onClick={() => setShowResults((open) => !open)}
            >
              {showResults ? 'Hide' : 'Results'}
            </button>
          </Row>
        )}
        {run && showResults && (
          <div className="px-3 py-3">
            <DreamAllResults run={run} onOpenReport={openReport} headline={false} />
          </div>
        )}
      </Group>
      <InlineError message={act.error ?? (problem || null)} />
    </div>
  );
}

function nightlyStatus(
  nightly: ReturnType<typeof useDreamAll>['nightly'],
  botCount: number,
): string {
  const total = nightly?.total ?? botCount;
  const status =
    !nightly || nightly.enabled === 0
      ? 'Off'
      : nightly.mixed
        ? `On for ${nightly.enabled} of ${total} bots · different times`
        : nightly.enabled === total
          ? `On at ${nightly.time} · ${nightly.timezone}`
          : `On at ${nightly.time} for ${nightly.enabled} of ${total} bots`;

  return status;
}

function DreamAllControl({
  active,
  busy,
  empty,
  start,
  stop,
}: Pick<ReturnType<typeof useDreamAll>, 'active' | 'busy' | 'start' | 'stop'> & {
  empty: boolean;
}) {
  return (
    <Row
      label="Dream all bots now"
      help={
        active ? 'Each bot dreams in turn.' : 'One private pass for each bot, one after another.'
      }
    >
      {active ? (
        <button type="button" className={quietButton} disabled={busy} onClick={() => void stop()}>
          {busy ? 'Stopping…' : 'Stop'}
        </button>
      ) : (
        <button
          type="button"
          className={quietButton}
          disabled={busy || empty}
          onClick={() => void start()}
        >
          {busy ? 'Starting…' : 'Dream all'}
        </button>
      )}
    </Row>
  );
}
