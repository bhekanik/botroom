import type { KnowledgeNote } from '../../../contracts/generated/api-types.generated.ts';

export function knowledgeNote(overrides: Partial<KnowledgeNote> = {}): KnowledgeNote {
  return {
    id: 'note',
    title: 'Fixture note',
    body: 'Fixture body',
    type: 'fact',
    tags: [],
    links: [],
    claim: 'observation',
    eventTime: null,
    validFrom: null,
    validUntil: null,
    confidence: 1,
    sensitivity: 'ordinary',
    revision: 1,
    scope: 'private',
    observed: '2026-11-15T00:00:00.000Z',
    editable: true,
    sources: [],
    citation: 'knowledge:note@1',
    ...overrides,
  };
}
