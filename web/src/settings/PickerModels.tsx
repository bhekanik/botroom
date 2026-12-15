import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useWorkspace } from '@/workspace-context';
import { useToast } from '@/components';
import {
  viewerIsOwner,
  setModelSetting,
  undoModelSetting,
  modelSettings,
  isSubscription,
  undoFailure,
  enableCustomModel,
  type Model,
} from '@/data';
import { Help, InlineError, SectionHeading } from '@/forms';
import { useAction } from '@/forms';
import { customProvidersKey } from './custom-providers-data';
import { customProvidersQuery } from './settings-queries';
import { OpenRouterPicker } from './OpenRouterPicker';
import { PickerGroup, type PickerRow } from './PickerGroup';

export function PickerModels() {
  return (
    <div className="flex flex-col gap-3">
      <SectionHeading
        title="Models in your pickers"
        help="Bots, chats and the settings below offer these. A bot already on another model keeps it."
      />
      <SubscriptionPicker />
      <OpenRouterPicker />
      <CustomPickers />
    </div>
  );
}

function SubscriptionPicker() {
  const { state, refresh } = useWorkspace();
  const toast = useToast();
  const action = useAction();
  const owner = viewerIsOwner(state);
  const picker = modelSettings(state)?.picker ?? null;
  const subscription = state.models.filter(isSubscription);
  if (!subscription.length) return null;

  const toggle = (model: Model, on: boolean) => {
    if (!picker) return;
    const show = new Set(picker.show),
      hide = new Set(picker.hide);
    const list = model.curated ? hide : show;
    if (model.curated ? on : !on) list.delete(model.id);
    else list.add(model.id);
    return action.run(model.id, async () => {
      const result = await setModelSetting('picker', {
        value: { show: [...show], hide: [...hide] },
        expectedRevision: picker.revision,
      });
      await refresh();
      const id = result.revision;
      toast.show(
        'Models in pickers changed',
        typeof id === 'number'
          ? {
              label: 'Undo',
              run: () => {
                void undoModelSetting('picker', { id, expectedRevision: id }).then(
                  () => refresh(),
                  (error) => {
                    toast.show(undoFailure(error));
                    void refresh();
                  },
                );
              },
            }
          : undefined,
      );
    });
  };
  const row = (model: Model): PickerRow => ({
    id: model.id,
    label: model.name || model.id,
    on: model.visible === true,
    disabled: !owner || !picker || !!action.pending,
    toggle: (next) => void toggle(model, next),
  });
  const older = subscription.filter((model) => model.older && !model.curated).map(row);
  return (
    <PickerGroup
      title="ChatGPT"
      shown={subscription.filter((model) => model.curated).map(row)}
      more={older}
      moreLabel="Show older models"
    >
      {!owner && <Help>Only the workspace owner can change which ones show.</Help>}
      <InlineError message={action.error} />
    </PickerGroup>
  );
}

function CustomPickers() {
  const { refresh } = useWorkspace();
  const client = useQueryClient();
  const action = useAction();
  const query = useQuery(customProvidersQuery);
  const mine = query.data?.providers.filter((provider) => provider.mine) ?? [];
  return (
    <>
      {mine.map((provider) => {
        const rows = provider.models.map((model): PickerRow => ({
          id: model.id,
          label: model.id,
          on: model.enabled,
          disabled: !!action.pending,
          toggle: (next) =>
            void action.run(model.id, async () => {
              await enableCustomModel(provider.id, { model: model.id, enabled: next });
              await client.invalidateQueries({ queryKey: customProvidersKey });
              await refresh();
            }),
        }));
        return (
          <PickerGroup
            key={provider.id}
            title={provider.name}
            shown={rows.filter((row) => row.on)}
            more={rows.filter((row) => !row.on)}
            moreLabel="Show the other models"
            searchLabel={`Search ${provider.name} models`}
            empty="No models switched on. Test the connection, or add one by hand under Advanced."
          />
        );
      })}
      <InlineError message={action.error} />
    </>
  );
}
