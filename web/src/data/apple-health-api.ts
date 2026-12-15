import { getV1, postV1 } from './api';
import type {
  AppleHealth,
  AppleHealthConfigSet,
  AppleHealthDisconnect,
  AppleHealthWebhookRotated,
} from '../../../contracts/generated/api-types.generated.ts';

export type AppleHealthSettings = AppleHealth;
export type AppleHealthWebhookToken = AppleHealthWebhookRotated;

export const readAppleHealth = (signal?: AbortSignal) =>
  getV1('/api/v1/apple-health', signal) as Promise<AppleHealth>;
export const configureAppleHealth = (input: AppleHealthConfigSet) =>
  postV1('/api/v1/apple-health/config', input) as Promise<AppleHealth>;
export const rotateAppleHealthWebhook = () =>
  postV1('/api/v1/apple-health/webhook/rotate', {}) as Promise<AppleHealthWebhookRotated>;
export const revokeAppleHealthWebhook = () =>
  postV1('/api/v1/apple-health/webhook/revoke', {}) as Promise<AppleHealth>;
export const disconnectAppleHealth = (input: AppleHealthDisconnect) =>
  postV1('/api/v1/apple-health/disconnect', input) as Promise<AppleHealth>;
