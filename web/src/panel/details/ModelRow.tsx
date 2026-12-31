import { ModelCombobox, modelEntries } from '@/models';
import {
  PAY_PER_USE,
  dataNote,
  changePreference,
  undoPreference,
  preferenceRevision,
  undoFailure,
  type Bot,
} from '@/data';
import { ownerOnlyLine, ownsBot } from '@/sharing';
import { useState } from 'react';
import { useToast } from '@/components';
import { useWorkspace } from '@/workspace-context';
import { Problem, Row } from '@/forms';
import { TextAction } from '../rows';
import { useBusyAction as useAction } from '@/forms';
import { useSettingsNavigation } from '@/routes';

export function ModelRow({ bot }: { bot: Bot }) {
  const { state, chatId, refresh } = useWorkspace();
  const settings = useSettingsNavigation();
  const toast = useToast();
  const action = useAction();
  const [pending, setPending] = useState<string | null>(null);
  const current = `${bot.provider}/${bot.model}`;
  const entries = modelEntries(state.models, {
    current: [{ provider: bot.provider, model: bot.model }],
    strongFirst: true,
    orchestrator: true,
  });
  const shown = pending ?? current;
  if (pending !== null && pending === current) setPending(null);

  const choose = async (value: string) => {
    if (value === current) return;
    const [provider, ...rest] = value.split('/');
    const expectedRevision = preferenceRevision(state, `model:${bot.id}`);
    setPending(value);
    const result = await action.run(() =>
      changePreference({
        botId: bot.id,
        ...(chatId ? { chatId } : {}),
        setting: 'model',
        ...(expectedRevision !== undefined ? { expectedRevision } : {}),
        value: { provider: provider!, model: rest.join('/') },
      }),
    );
    if (!result) {
      setPending(null);
      return;
    }
    await refresh();
    const id = result.revision;
    toast.show(
      'Default model changed',
      typeof id === 'number'
        ? {
            label: 'Undo',
            run: () => {
              void undoPreference({
                botId: bot.id,
                ...(chatId ? { chatId } : {}),
                id,
                expectedRevision: id,
              }).then(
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
  };
  const owner = ownsBot(state, bot);
  const why = !owner
    ? ownerOnlyLine(bot)
    : !state.models.length
      ? 'No models to choose from yet. Add one in Models.'
      : null;
  return (
    <Row
      label="Default model"
      help={
        action.problem ? (
          <Problem>{action.problem}</Problem>
        ) : why ? (
          why
        ) : bot.provider === 'openrouter' ? (
          `${PAY_PER_USE}, from each person’s own key. ${dataNote(bot.model, state.models)}`
        ) : undefined
      }
    >
      {owner && !state.models.length ? (
        <TextAction onClick={() => settings.open('models')}>Open Models</TextAction>
      ) : (
        <ModelCombobox
          label="Default model"
          entries={entries}
          value={shown}
          onSelect={(value) => void choose(value)}
          disabled={action.busy || !state.models.length || !owner}
          triggerClassName="max-w-44 max-sm:min-h-11 pointer-coarse:min-h-11"
        />
      )}
    </Row>
  );
}
