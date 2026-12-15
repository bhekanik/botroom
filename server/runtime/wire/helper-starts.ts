import { createHelperStarts } from '../../work/index.ts';
import type { Late } from './late.ts';
import type { ToolsInput } from './tools-options.ts';

export function wireHelperStarts(before: ToolsInput, late: Late) {
  late.helperStarts = createHelperStarts({
    store: before.store,
    helpers: before.helpers,
    attenuateFor: before.attenuateFor,
    startHelperChat: before.startHelperChat,
    submit: before.submit,
    stopTree: before.stopTree,
    stopEpochs: before.stopEpochs,
    accountOf: before.accountOf,
    isTaskRoot: before.isTaskRoot,
    initiativeRoot: before.initiativeRoot,
    record: before.record,
    recording: before.recording,
    savedInput: before.savedInput,
    conversationGoals: before.conversationGoals,
    currentModel: before.currentModel,
    trailOf: (chatId, rootRunId) => late.trailOf(chatId, rootRunId),
    vault: before.vault,
  });
  return late.helperStarts;
}
