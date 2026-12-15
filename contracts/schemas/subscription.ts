import { z } from './schema.ts';
import type {
  SubscriptionView as View,
  SubscriptionLogin as Login,
  SubscriptionSubmitted as Submitted,
  SubscriptionModels as Models,
} from '../generated/api-types.generated.ts';

const view = z.looseObject;
const Flow = view({
  id: z.string().min(1),
  status: z.string(),
  expires: z.number(),
  url: z.string().optional(),
  error: z.string().optional(),
  prompt: view({ id: z.string().min(1), message: z.string(), placeholder: z.string() }).optional(),
});
const login = {
  provider: z.literal('openai'),
  method: z.literal('chatgpt'),
  flow: Flow.nullable(),
};
export const SubscriptionLogin = view(login);
export const SubscriptionView = view({
  ...login,
  connected: z.boolean(),
  expired: z.boolean(),
  usingHouseholdSignIn: z.boolean(),
  householdCanUse: z.boolean().optional(),
});
export const SubscriptionSubmitted = view({ submitted: z.literal(true) });
const Model = view({
  provider: z.string(),
  id: z.string().min(1),
  name: z.string(),
  input: z.array(z.enum(['text', 'image'])),
  contextWindow: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
});
export const SubscriptionModels = view({ connected: z.boolean(), models: z.array(Model) });
export const SubscriptionStep = z.union([
  SubscriptionLogin,
  SubscriptionSubmitted,
  SubscriptionModels,
]);

export function parseSubscription(input: unknown): View {
  const result = SubscriptionView.safeParse(input);
  if (!result.success) throw new Error('Couldn’t read your ChatGPT sign-in.');
  return result.data;
}
export function parseSubscriptionLogin(input: unknown): Login {
  const result = SubscriptionLogin.safeParse(input);
  if (!result.success) throw new Error('Couldn’t read the sign-in attempt.');
  return result.data;
}
export function parseSubscriptionSubmitted(input: unknown): Submitted {
  const result = SubscriptionSubmitted.safeParse(input);
  if (!result.success) throw new Error('Couldn’t confirm your sign-in response.');
  return result.data;
}
export function parseSubscriptionModels(input: unknown): Models {
  const result = SubscriptionModels.safeParse(input);
  if (!result.success) throw new Error('Couldn’t read your subscription models.');
  return result.data;
}
