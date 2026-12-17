import { useState } from 'react';
import { useWorkspace } from '@/workspace-context';
import { useToast } from '@/components';
import {
  applyBotsModel,
  modelValue,
  splitModelValue,
  undoBotsModel,
  viewerIsOwner,
  type ModelSettings,
} from '@/data';
import { modelEntries, type ModelEntry } from '@/models';

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

type Chosen = ModelSettings['jobs']['new_bot']['chosen'];

const differs = (chosen: Chosen, value: string) =>
  !chosen || modelValue(chosen.provider, chosen.model) !== value;

function planned(changing: number, newBotsChange: boolean) {
  const what = [
    changing ? plural(changing, 'bot', 'bots') : null,
    newBotsChange ? 'new bots' : null,
  ]
    .filter(Boolean)
    .join(' and ');
  const description = `${
    changing
      ? `${plural(changing, 'bot changes its', 'bots change their')} own model.`
      : 'Every bot you own already uses it.'
  }${newBotsChange ? ' New bots will start on it.' : ''} Chats that chose their own model keep it. One Undo puts everything back.`;
  return { what, description };
}

function useApplyBotsModel() {
  const { refresh } = useWorkspace();
  const toast = useToast();
  return async (value: string, what: string, chosen: ModelEntry | undefined) => {
    const result = await applyBotsModel(splitModelValue(value));
    await refresh();
    const id = result.revision;
    const kept = result.chatsKeepingModel
      ? ` ${plural(result.chatsKeepingModel, 'chat keeps its', 'chats keep their')} own model.`
      : '';
    toast.show(
      `${what.charAt(0).toUpperCase()}${what.slice(1)} now use ${chosen?.label ?? 'that model'}.${kept}`,
      typeof id === 'number'
        ? {
            label: 'Undo',
            run: () => {
              void undoBotsModel({ id, expectedRevision: id }).then(
                () => refresh(),
                (error: unknown) =>
                  toast.show(error instanceof Error ? error.message : 'Couldn’t undo that change'),
              );
            },
          }
        : undefined,
    );
  };
}

export function useAllBotsModel(settings: ModelSettings) {
  const { state } = useWorkspace();
  const toast = useToast();
  const applyModel = useApplyBotsModel();
  const owner = viewerIsOwner(state);
  const [pending, setPending] = useState<string | null>(null);
  const entries = modelEntries(state.models, {
    scope: owner ? 'workspace' : 'account',
    strongFirst: true,
    orchestrator: true,
  });
  const mine = state.bots.filter((bot) => bot.access?.mine);
  const differing = (value: string) =>
    mine.filter((bot) => modelValue(bot.provider, bot.model) !== value).length;
  const newBot = settings.jobs.new_bot.chosen;
  const chosen = pending ? entries.find((entry) => entry.value === pending) : undefined;
  const changing = pending ? differing(pending) : 0;
  const newBotsChange = owner && !!pending && differs(newBot, pending);

  const choose = (value: string) => {
    const already = !differing(value) && (!owner || !differs(newBot, value));
    if (already) toast.show('Your bots already use that model');
    else setPending(value);
  };
  const plan = planned(changing, newBotsChange);

  return {
    owner,
    entries,
    hasBots: mine.length > 0,
    pending,
    chosen,
    ...plan,
    choose,
    close: () => setPending(null),
    apply: () => applyModel(pending!, plan.what, chosen),
  };
}
