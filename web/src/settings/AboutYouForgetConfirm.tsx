import type { AboutYouEntry } from '../../../contracts/generated/api-types.generated.ts';
import { focusOnMount } from '@/forms';
import { forgetPreview } from './about-you-data';
import { Button } from '@/components/ui/button';

export function ForgetConfirm({
  entry,
  busy,
  pending,
  onCancel,
  onForget,
}: {
  entry: AboutYouEntry;
  busy: boolean;
  pending: boolean;
  onCancel: () => void;
  onForget: () => void;
}) {
  return (
    <div
      role="group"
      aria-label={`Forget ${entry.text}?`}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onCancel();
        }
      }}
      className="flex flex-col gap-3 rounded-[10px] bg-accent/60 px-3 py-2.5"
    >
      <p className="break-words">
        {forgetPreview(entry)} Your bots stop using it and can’t save it again. If you tell them
        again in other words, they may. Chats that mention it keep what was said, and old backups
        may still hold it.
      </p>
      <div className="flex justify-end gap-2">
        <Button ref={focusOnMount} variant="outline" onClick={onCancel}>
          Keep it
        </Button>
        <Button variant="destructive" disabled={busy} onClick={onForget}>
          {pending ? 'Forgetting…' : 'Forget'}
        </Button>
      </div>
    </div>
  );
}
