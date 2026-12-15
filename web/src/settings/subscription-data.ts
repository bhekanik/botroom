import type { SubscriptionView } from '../../../contracts/generated/api-types.generated.ts';

export type Subscription = SubscriptionView;
export type SubscriptionFlow = NonNullable<Subscription['flow']>;

export const subscriptionKey = ['settings', 'subscription'] as const;
