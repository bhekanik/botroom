import { useWorkspace } from '@/workspace-context';
import { useToast } from '@/components';
import {
  ApiError,
  errorMessage,
  setBackgroundModel,
  undoBackgroundModel,
  splitModelValue,
  type BackgroundEntry,
  type BackgroundJob,
} from '@/data';
import { useAction } from '@/forms';

export const AUTOMATIC = '__automatic__';
export const OFF = '__off__';

export function useSaveBackgroundModel(job: BackgroundJob, label: string, entry: BackgroundEntry) {
  const { refresh } = useWorkspace();
  const toast = useToast();
  const action = useAction();
  const save = (next: string) =>
    action.run(job, async () => {
      const result = await setBackgroundModel(job, {
        value: next === AUTOMATIC || next === OFF ? null : splitModelValue(next),
        expectedRevision: entry.revision,
      });
      await refresh();
      const id = result.revision;
      const undo = () => {
        void undoBackgroundModel(job, { id, expectedRevision: id })
          .then(() => refresh())
          .catch((error) => {
            toast.show(
              errorMessage(error, 'Couldn’t undo that model change.'),
              error instanceof ApiError && error.network
                ? { label: 'Retry', run: undo }
                : undefined,
            );
          });
      };
      toast.show(`${label} model changed`, { label: 'Undo', run: undo });
    });

  return { action, save };
}
