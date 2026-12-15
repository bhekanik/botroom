import type { RefObject } from 'react';
import type { Bot } from '@/data';
import { MeetingCaptureSheet, RunJobSheet, ScheduleSheet } from '@/panel';
import { LIMITS } from './ComposerTools';
import { ComposerFilesDialog } from './composer-files-dialog';

export type ComposerFlow = 'run' | 'schedule' | 'meeting' | null;

export function ComposerDialogs({
  bot,
  filesOpen,
  setFilesOpen,
  flow,
  setFlow,
  picker,
  canAdd,
}: {
  bot: Bot;
  filesOpen: boolean;
  setFilesOpen: (open: boolean) => void;
  flow: ComposerFlow;
  setFlow: (flow: ComposerFlow) => void;
  picker: RefObject<HTMLInputElement | null>;
  canAdd: boolean;
}) {
  return (
    <>
      <ComposerFilesDialog
        open={filesOpen}
        onOpenChange={setFilesOpen}
        limits={LIMITS}
        onAdd={
          !canAdd
            ? undefined
            : () => {
                setFilesOpen(false);
                picker.current?.click();
              }
        }
      />
      <RunJobSheet
        bot={bot}
        open={flow === 'run'}
        onOpenChange={(open) => {
          if (!open) setFlow(null);
        }}
      />
      <ScheduleSheet
        bot={bot}
        open={flow === 'schedule'}
        onOpenChange={(open) => {
          if (!open) setFlow(null);
        }}
      />
      <MeetingCaptureSheet
        bot={bot}
        open={flow === 'meeting'}
        onOpenChange={(open) => {
          if (!open) setFlow(null);
        }}
      />
    </>
  );
}
