import { useId, useRef, useState } from 'react';
import { forgetAboutYou, updateAboutYou } from '@/data';
import type {
  AboutYouEntry,
  AboutYou as AboutYouView,
} from '../../../contracts/generated/api-types.generated.ts';
import { BELOW_SM_QUERY, useMediaQuery } from '@/lib';
import { Row, type Option, type useAction } from '@/forms';
import { EntryActions } from './AboutYouEntryActions';
import { EntryEdit } from './AboutYouEntryEdit';
import { ForgetConfirm } from './AboutYouForgetConfirm';
import { EntryLabel, EntrySource, EntryWhy } from './AboutYouEntryText';

type Action = ReturnType<typeof useAction>;

export function EntryRow({
  entry,
  data,
  options,
  action,
  reload,
  onForgotten,
}: {
  entry: AboutYouEntry;
  data: AboutYouView;
  options: Option[];
  action: Action;
  reload: () => Promise<void>;
  onForgotten: () => void;
}) {
  const [editing, setEditing] = useState<{ revision: number } | null>(null);
  const [why, setWhy] = useState(false);
  const [forgetting, setForgetting] = useState(false);
  const forgetTrigger = useRef<HTMLButtonElement>(null);
  const moreTrigger = useRef<HTMLButtonElement>(null);
  const narrow = useMediaQuery(BELOW_SM_QUERY);
  const whyId = useId();
  const busy = !!action.pending;
  const pin = () =>
    void action.run(`pin-${entry.id}`, async () => {
      await updateAboutYou(entry.id, { expectedRevision: entry.revision, pinned: !entry.pinned });
      await reload();
    });
  const forget = () =>
    void action
      .run(`forget-${entry.id}`, async () => {
        await forgetAboutYou(entry.id, entry.revision);
        await reload();
      })
      .then((forgotten) => {
        if (forgotten !== undefined) onForgotten();
      });
  const startForgetting = () => {
    setWhy(false);
    setForgetting(true);
  };
  const cancelForget = () => {
    setForgetting(false);
    (narrow ? moreTrigger : forgetTrigger).current?.focus();
  };
  if (editing)
    return (
      <EntryEdit
        entry={entry}
        revision={editing.revision}
        options={options}
        action={action}
        reload={reload}
        onDone={() => setEditing(null)}
      />
    );
  return (
    <div role="group" aria-label={entry.text}>
      <Row
        label={<EntryLabel entry={entry} />}
        help={<EntrySource entry={entry} enabled={data.enabled} />}
      >
        <EntryActions
          narrow={narrow}
          why={why}
          whyId={whyId}
          moreTrigger={moreTrigger}
          onWhy={() => {
            setWhy(!why);
            setForgetting(false);
          }}
          pinned={entry.pinned}
          busy={busy}
          forgetting={forgetting}
          forgetTrigger={forgetTrigger}
          onPin={pin}
          onEdit={() => setEditing({ revision: entry.revision })}
          onForget={startForgetting}
        />
      </Row>
      {(why || forgetting) && (
        <div className="flex flex-col gap-2 px-3.5 pb-3 text-sm">
          {why && <EntryWhy id={whyId} entry={entry} />}
          {forgetting && (
            <ForgetConfirm
              entry={entry}
              busy={busy}
              pending={action.pending === `forget-${entry.id}`}
              onCancel={cancelForget}
              onForget={forget}
            />
          )}
        </div>
      )}
    </div>
  );
}
