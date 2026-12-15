import { type ModelSettings } from '@/data';
import { ModelCombobox } from '@/models';
import { Row } from '@/forms';
import { Confirm } from '@/panel';
import { useAllBotsModel } from './use-all-bots-model';

export function AllBotsModel({ settings }: { settings: ModelSettings }) {
  const { owner, entries, hasBots, pending, chosen, what, description, choose, close, apply } =
    useAllBotsModel(settings);

  return (
    <>
      <Row
        label="All your bots"
        help={
          owner
            ? 'Put every bot you own, and the bots you make next, on one model. Chats that chose their own model keep it.'
            : 'Put every bot you own on one model. Chats that chose their own model keep it.'
        }
      >
        <ModelCombobox
          label="Model for all your bots"
          entries={entries}
          value={null}
          placeholder="Choose a model"
          disabled={!hasBots && !owner}
          onSelect={choose}
        />
      </Row>
      <Confirm
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        title={`Use ${chosen?.label ?? 'this model'} for ${what || 'your bots'}?`}
        description={description}
        confirmLabel={`Change ${what || 'bots'}`}
        destructive={false}
        onConfirm={apply}
      />
    </>
  );
}
