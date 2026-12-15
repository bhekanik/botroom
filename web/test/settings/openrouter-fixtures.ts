import type { OpenRouterView } from '../../../contracts/generated/api-types.generated.ts';

export const disconnectedOpenRouter = {
  connected: false,
  storage: true,
  usingHouseholdKey: false,
  householdCanUse: false,
  monthlyCapMicros: null,
  spend: { amountMicros: 0, reservedMicros: 0, from: 0, currency: 'USD' },
  fetched: null,
  modelsError: null,
  models: null,
  rankings: {
    mode: 'measured',
    fetched: null,
    revision: 0,
    key: { connected: false, storage: true },
    models: 0,
    error: null,
  },
} satisfies OpenRouterView;
