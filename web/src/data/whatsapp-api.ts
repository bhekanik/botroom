import { getV1, postV1 } from './api';
import type {
  WhatsApp,
  WhatsAppDisconnectInput,
  WhatsAppPairInput,
  WhatsAppRecipientInput,
  WhatsAppTestResult,
} from '../../../contracts/generated/api-types.generated.ts';

export type WhatsAppSettings = WhatsApp;
export type WhatsAppTestReceipt = WhatsAppTestResult;

export const readWhatsApp = (signal?: AbortSignal) =>
  getV1('/api/v1/whatsapp', signal) as Promise<WhatsApp>;
export const pairWhatsApp = (input: WhatsAppPairInput) =>
  postV1('/api/v1/whatsapp/pair', input) as Promise<WhatsApp>;
export const setWhatsAppRecipient = (input: WhatsAppRecipientInput) =>
  postV1('/api/v1/whatsapp/recipient', input) as Promise<WhatsApp>;
export const testWhatsApp = () =>
  postV1('/api/v1/whatsapp/test', {}) as Promise<WhatsAppTestResult>;
export const disconnectWhatsApp = (input: WhatsAppDisconnectInput = {}) =>
  postV1('/api/v1/whatsapp/disconnect', input) as Promise<WhatsApp>;
