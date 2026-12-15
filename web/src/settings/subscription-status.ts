import type { Subscription } from './subscription-data';

export function subscriptionStatus(data: Subscription): string {
  const flow = data.flow;
  if (flow?.status === 'pending') return 'Waiting for you to finish signing in on OpenAI.';
  if (flow?.status === 'finishing') return 'Signed in. Loading your models…';
  if (data.expired) return 'Your ChatGPT sign-in expired. Sign in again to use your subscription.';
  if (flow?.status === 'cancelled')
    return 'Sign-in cancelled. Your existing connection wasn’t removed.';
  if (flow?.status === 'expired') return 'Sign-in expired. Start again when you’re ready.';
  if (data.usingHouseholdSignIn)
    return 'Not signed in yourself. Your bots use the household’s shared ChatGPT sign-in until you sign in.';
  return data.connected
    ? 'Connected. Your bots use your own ChatGPT subscription.'
    : 'Not connected. Sign in to your own ChatGPT to use models included in your plan.';
}
