import { useId } from 'react';
import { setModelSetting, undoModelSetting, type OpenRouterSettings, type Rankings } from '@/data';
import { useToast } from '@/components';
import { Switch } from '@/components/ui/switch';
import { MeasuredAttribution } from '@/models';
import { Group, Help, Row, type useAction } from '@/forms';
import { AaKey } from './ArtificialAnalysisKey';

type Action = ReturnType<typeof useAction>;
type Apply = (send: () => Promise<OpenRouterSettings>) => Promise<void>;

export function ModelRanking({
  data,
  owner,
  action,
  apply,
  refreshAll,
}: {
  data: OpenRouterSettings;
  owner: boolean;
  action: Action;
  apply: Apply;
  refreshAll: () => Promise<void>;
}) {
  const rankings: Rankings | null = data.rankings ?? null;
  const switchId = useId();
  const toast = useToast();
  if (!rankings) return null;
  const measured = rankings.mode === 'measured';
  const setMode = (next: boolean) =>
    void action.run('ranking', async () => {
      const result = await setModelSetting('ranking', {
        value: next ? 'measured' : 'curated',
        expectedRevision: rankings.revision ?? 0,
      });
      await refreshAll();
      const id = result.revision;
      toast.show(
        next ? 'Ranking by measured data' : 'Using the curated families',
        typeof id === 'number'
          ? {
              label: 'Undo',
              run: () => {
                void undoModelSetting('ranking', { id, expectedRevision: id }).then(
                  refreshAll,
                  () => toast.show('A newer change exists; undo skipped'),
                );
              },
            }
          : undefined,
      );
    });
  const keyMissing = measured && owner && rankings.key && !rankings.key.connected;
  return (
    <div className="flex flex-col gap-2">
      <Group>
        <Row
          labelFor={switchId}
          label="Rank by measured data"
          help={
            measured
              ? 'Intelligence Index from Artificial Analysis, speed measured by OpenRouter, refreshed daily.'
              : 'Off: the newest model of each curated family.'
          }
        >
          <Switch
            id={switchId}
            aria-label="Rank by measured data"
            checked={measured}
            disabled={!owner || !!action.pending}
            onCheckedChange={setMode}
          />
        </Row>
        {owner && rankings.key && (
          <AaKey rankings={rankings} aaKey={rankings.key} action={action} apply={apply} />
        )}
      </Group>
      {!owner && <Help>Only the workspace owner can change this.</Help>}
      {keyMissing && (
        <Help>
          Add a free Artificial Analysis key to rank by measured data. Until then the curated
          families are used.
        </Help>
      )}
      {owner && rankings.error && (
        <Help className="text-destructive">
          {rankings.error} Botroom keeps using the last good data.
        </Help>
      )}
      {data.models?.ranking === 'measured' && <MeasuredAttribution className="px-1" />}
    </div>
  );
}
