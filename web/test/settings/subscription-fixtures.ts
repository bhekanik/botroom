import type { SubscriptionView } from '../../../contracts/generated/api-types.generated.ts';

export const disconnectedSubscription = {
  provider: 'openai',
  method: 'chatgpt',
  connected: false,
  expired: false,
  usingHouseholdSignIn: false,
  flow: null,
} satisfies SubscriptionView;
