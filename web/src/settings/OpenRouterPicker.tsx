import { useState } from 'react';
import {
  viewerIsOwner,
  PAY_PER_USE,
  enableOpenRouterModel,
  evidenceText,
  filterAll,
  formatPrice,
  type PaidModel,
} from '@/data';
import { useWorkspace } from '@/workspace-context';
import { Disclosure, Help } from '@/forms';
import { ModelRanking } from './ModelRanking';
import { rankingHelp } from './ranking-help';
import { PickerGroup, type PickerRow } from './PickerGroup';
import { useOpenRouter } from './use-openrouter';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';

export function OpenRouterPicker() {
  const { state } = useWorkspace();
  const owner = viewerIsOwner(state);
  const { data, action, apply, reload } = useOpenRouter();
  const [includeHidden, setIncludeHidden] = useState(false);
  if (!data || !(data.connected || data.usingHouseholdKey)) return null;
  if (!data.models) return <Help>{data.modelsError ?? 'Loading your OpenRouter models…'}</Help>;
  const row = (model: PaidModel, group?: string): PickerRow => ({
    id: model.id,
    label: model.name,
    on: model.enabled,
    disabled: !!action.pending,
    help: [group, model.lab, evidenceText(model), formatPrice(model.price)]
      .filter(Boolean)
      .join(' · '),
    toggle: (next) =>
      void action.run(model.id, () =>
        apply(() => enableOpenRouterModel({ id: model.id, enabled: next })),
      ),
  });
  const shown = [
    ...data.models.curated
      .filter((model) => model.tier === 'fast')
      .map((model) => row(model, 'Fast')),
    ...data.models.curated
      .filter((model) => model.tier === 'strongest')
      .map((model) => row(model, 'Strongest')),
  ];
  const more = filterAll(data.models.others, '', includeHidden).map((model) => row(model));
  return (
    <PickerGroup
      title={`OpenRouter · ${PAY_PER_USE}`}
      shown={shown}
      more={more}
      moreLabel="Show all OpenRouter models"
      searchLabel="Search OpenRouter models"
      empty="No OpenRouter models are listed yet."
      moreControls={
        <Label className="px-1 font-normal text-muted-foreground">
          <Checkbox
            checked={includeHidden}
            onCheckedChange={(checked) => setIncludeHidden(checked === true)}
          />
          Previews and dated versions
        </Label>
      }
    >
      {data.modelsError && <Help className="text-destructive">{data.modelsError}</Help>}
      <Help>Prices are per million tokens (input · output). {rankingHelp(data)}</Help>
      <Disclosure summary="How Fast and Strongest are chosen">
        <ModelRanking data={data} owner={owner} action={action} apply={apply} refreshAll={reload} />
      </Disclosure>
    </PickerGroup>
  );
}
