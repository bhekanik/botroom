import type { DreamAllPreview } from '../../../contracts/generated/api-types.generated.ts';
import { useState } from 'react';
import { configureDreamAll, previewDreamAll } from '@/data';
import { useWorkspace } from '@/workspace-context';
import {
  Help,
  primaryButton,
  quietButton,
  destructiveButton,
  fieldClass,
  type useAction,
} from '@/forms';
import { NightlyPreview } from './NightlyPreview';

function NightlyEditorFooter({
  enabled,
  pending,
  eligible,
  hasPreview,
  onTurnOff,
  onConfirm,
}: {
  enabled: boolean;
  pending: string | null;
  eligible: number | null;
  hasPreview: boolean;
  onTurnOff: () => void;
  onConfirm: () => void;
}) {
  const confirmLabel =
    pending === 'confirm'
      ? 'Applying…'
      : `Confirm for ${eligible ?? 'all'} ${eligible === 1 ? 'bot' : 'bots'}`;
  return (
    <>
      {!hasPreview && (
        <Help className="px-0">
          Preview this time to see which bots are included before confirming.
        </Help>
      )}
      {hasPreview && eligible === 0 && (
        <Help className="px-0">
          Start a conversation with a bot first before turning on nightly dreaming.
        </Help>
      )}
      <div className="flex items-center gap-2">
        {enabled && (
          <button
            type="button"
            className={destructiveButton}
            disabled={!!pending}
            onClick={onTurnOff}
          >
            {pending === 'off' ? 'Turning off…' : 'Turn off'}
          </button>
        )}
        <button
          type="button"
          className={`${primaryButton} ml-auto`}
          disabled={!!pending || !hasPreview || eligible === 0}
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
      </div>
    </>
  );
}

export function NightlyEditor({
  startTime,
  enabled,
  act,
  onClose,
}: {
  startTime: string | null | undefined;
  enabled: boolean;
  act: ReturnType<typeof useAction>;
  onClose: () => void;
}) {
  const { state, refresh } = useWorkspace();
  const [time, setTime] = useState(startTime || '03:00');
  const [reply, setReply] = useState<{ roster: string; value: DreamAllPreview } | null>(null);
  const roster = state.bots.map((b) => b.id).join();
  const preview = reply?.roster === roster && reply.value.spec.time === time ? reply.value : null;
  const eligible = preview ? preview.bots.filter((b) => b.eligible).length : null;

  const runPreview = () =>
    act.run('preview', async () => {
      setReply({ roster, value: await previewDreamAll(time) });
    });
  const confirm = () =>
    act.run('confirm', async () => {
      if (!preview) throw new Error('Preview this time again.');
      await configureDreamAll({ previewId: preview.id, confirmed: true }).catch((reason) => {
        setReply(null);
        void refresh().catch(() => {});
        throw reason;
      });
      setReply(null);
      await refresh();
      onClose();
    });
  const turnOff = () =>
    act.run('off', async () => {
      await configureDreamAll({ enabled: false }).catch((reason) => {
        void refresh().catch(() => {});
        throw reason;
      });
      await refresh();
      onClose();
    });

  return (
    <div className="flex flex-col gap-3 px-4 py-3">
      <div className="flex items-end gap-3">
        <label
          className="flex flex-col gap-1 text-sm text-muted-foreground"
          htmlFor="dream-all-time"
        >
          Time
          <input
            id="dream-all-time"
            type="time"
            value={time}
            onChange={(e) => {
              setTime(e.target.value);
              setReply(null);
            }}
            className={`${fieldClass} w-32`}
          />
        </label>
        <button
          type="button"
          className={quietButton}
          disabled={!!act.pending || !time}
          onClick={() => void runPreview()}
        >
          {act.pending === 'preview' ? 'Previewing…' : 'Preview'}
        </button>
      </div>
      <Help className="px-0">In the workspace timezone. One private pass per bot each night.</Help>
      {preview && <NightlyPreview preview={preview} />}
      <NightlyEditorFooter
        enabled={enabled}
        pending={act.pending}
        eligible={eligible}
        hasPreview={!!preview}
        onTurnOff={() => void turnOff()}
        onConfirm={() => void confirm()}
      />
    </div>
  );
}
