import type { SearchKind } from './search-api';

export const KIND_LABEL = {
  message: 'Message',
  decision: 'Decision',
  result: 'Result',
  work_item: 'Work',
  artifact: 'Artifact',
  knowledge: 'Memory',
  constraint: 'Constraint',
  proposal: 'Memory change',
} satisfies Record<SearchKind, string>;

export const KIND_FILTERS: readonly { id: string; label: string; kinds: readonly SearchKind[] }[] =
  [
    { id: 'message', label: 'Messages', kinds: ['message'] },
    { id: 'decision', label: 'Decisions', kinds: ['decision'] },
    { id: 'result', label: 'Results', kinds: ['result'] },
    { id: 'work', label: 'Work', kinds: ['work_item'] },
    { id: 'artifact', label: 'Artifacts', kinds: ['artifact'] },
    { id: 'memory', label: 'Memory', kinds: ['knowledge', 'proposal'] },
    { id: 'constraint', label: 'Constraints', kinds: ['constraint'] },
  ];
