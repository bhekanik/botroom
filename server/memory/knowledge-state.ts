export const KNOWLEDGE_STATUSES = Object.freeze(['active', 'forgotten', 'superseded'] as const);

export const KNOWLEDGE_SCOPES = Object.freeze(['private', 'shared'] as const);

export const knowledgeLifecycle = Object.freeze({
  save: Object.freeze({ from: Object.freeze(['active']), to: 'active' }),
  forget: Object.freeze({ from: Object.freeze(['active']), to: 'forgotten' }),
  supersede: Object.freeze({ from: Object.freeze(['active']), to: 'superseded' }),
});

export const knowledgeSharing = Object.freeze({
  share: Object.freeze({ requires: Object.freeze(['active']), to: 'shared' }),
  reset: Object.freeze({ on: Object.freeze(['save', 'forget', 'supersede']), to: 'private' }),
});
