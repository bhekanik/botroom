import { createArtifactCompletion } from '../artifact-completion.ts';
import { createWorkArtifactCompletion } from '../work-artifact-completion.ts';
import { createWorkOwnerCorrections } from '../work-owner-corrections.ts';
import type { ToolsInput } from './tools-options.ts';

export function createToolArtifactChecks(before: ToolsInput) {
  const {
    store,
    requesters,
    attachments,
    stopEpochs,
    privacy,
    policy,
    connectors,
    pages,
    vault,
    accountOf,
    contextScope,
    savedInput,
    workItems,
    doneWhen,
    originOf,
  } = before;
  const checkArtifact = createArtifactCompletion({
    store,
    requesters,
    attachments,
    stopEpochs,
    privacy,
    policy,
    connectors,
    pages,
    metered: before.metered,
    resolveReviewModel: before.resolveReviewModel,
    vault,
    accountOf,
    contextScope,
    rawEntries: before.rawEntries,
    savedInput,
  });
  const checkWorkArtifact = createWorkArtifactCompletion({
    store,
    workItems,
    doneWhen,
    accountOf,
    originOf,
    checkArtifact,
    ownerCorrections: createWorkOwnerCorrections({
      store,
      workItems,
      doneWhen,
      requesters,
      privacy,
      policy,
      contextScope,
      stopEpochs,
    }),
  });
  return { checkArtifact, checkWorkArtifact };
}
