import { updateAboutYou } from '@/data';
import type { AboutYouEntry } from '../../../contracts/generated/api-types.generated.ts';
import type { Option, useAction } from '@/forms';
import { EntryForm } from './AboutYouEntryForm';

export function EntryEdit({
  entry,
  revision,
  options,
  action,
  reload,
  onDone,
}: {
  entry: AboutYouEntry;
  revision: number;
  options: Option[];
  action: ReturnType<typeof useAction>;
  reload: () => Promise<void>;
  onDone: () => void;
}) {
  const save = (text: string, category: string) =>
    action
      .run(`edit-${entry.id}`, async () => {
        await updateAboutYou(entry.id, { expectedRevision: revision, text, category }).catch(
          (reason) => {
            void reload().catch(() => {});
            throw reason;
          },
        );
        await reload();
      })
      .then((saved) => {
        if (saved) onDone();
      });
  return (
    <EntryForm
      options={options}
      action={action}
      actionKey={`edit-${entry.id}`}
      submitLabel="Save"
      initialText={entry.text}
      initialCategory={entry.category}
      onCancel={onDone}
      onSubmit={save}
    />
  );
}
