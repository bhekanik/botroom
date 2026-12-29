import {
  BotsModelApply,
  BotsModelUndo,
  OnboardingStep,
  PreferenceChange,
  PreferenceUndo,
} from '../../contracts/index.ts';

import type { z } from 'zod';
import type { Principal } from '../access/index.ts';

export type SettingsDependencies = {
  recheckConnector: (
    principal: Principal,
    input: { workerId: string; email: string; service: 'drive' | 'calendar' | 'sheets' },
  ) => Promise<unknown>;
  dismissConnector: (principal: Principal, input: { workerId: string; email: string }) => unknown;
  assertPrincipal: (principal: Principal) => Promise<void>;
  seeChat: (principal: Principal, chatId: string) => void;
  sendIn: (principal: Principal, chatId: string) => void;
  botOfChat: (chatId: string) => string | null;
  isWorkspaceOwner: (principal: Principal) => boolean;
  effect: (action: string, resource: string | undefined, scope: { chatId?: string }) => void;
  connection: (principal: Principal) => unknown;
  setTimezone: (change: { timezone: string }) => unknown;
  setView: (principal: Principal, change: { nerdView: boolean }) => unknown;
  answerSettingCard: (
    chatId: string,
    cardId: string,
    change: { timezone: string } | { applied: true },
  ) => unknown;
  cancelSettingCard: (chatId: string, cardId: string) => unknown;
  changePreference: (
    principal: Principal,
    input: z.infer<typeof PreferenceChange>,
  ) => Promise<unknown>;
  undoPreference: (principal: Principal, input: z.infer<typeof PreferenceUndo>) => Promise<unknown>;
  applyBotsModel: (principal: Principal, input: z.infer<typeof BotsModelApply>) => Promise<unknown>;
  undoBotsModel: (principal: Principal, input: z.infer<typeof BotsModelUndo>) => Promise<unknown>;
  answerQuestion: (chatId: string, questionId: string, change: Record<string, unknown>) => unknown;
  stepOnboarding: (
    principal: Principal,
    chatId: string,
    change: z.infer<typeof OnboardingStep>,
  ) => unknown;
  voice: (principal: Principal) => Promise<unknown>;
  configureVoice: (principal: Principal, change: Record<string, unknown>) => unknown;
  setVoiceKey: (
    principal: Principal,
    change: { provider: string; key: string },
  ) => Promise<unknown>;
  removeVoiceKey: (principal: Principal, provider: string) => unknown;
  saveVoiceProvider: (
    principal: Principal,
    change: { provider: string; config: Record<string, string>; token?: string | undefined },
  ) => Promise<unknown>;
  removeVoiceProvider: (principal: Principal, provider: string) => unknown;
  transcribe: (
    principal: Principal,
    input: {
      bytes: Buffer<ArrayBuffer>;
      type: string | undefined;
      provider: string | null;
      chatId: string | null;
      signal?: AbortSignal;
    },
  ) => Promise<unknown>;
  speak: (
    principal: Principal,
    input: {
      text: string;
      provider: string | null;
      voice: string | null;
      chatId: string | null;
      signal?: AbortSignal;
    },
  ) => Promise<SpokenAnswer>;
  prepareVoice: (
    principal: Principal,
    input: {
      text: string;
      mode: 'full' | 'block';
      chatId: string | null;
      signal?: AbortSignal;
    },
  ) => Promise<unknown>;
  webSearch: (principal: Principal) => unknown;
  setSearchKey: (
    principal: Principal,
    change: { provider: string; key: string } | { provider: 'treg'; enabled: boolean },
  ) => Promise<unknown>;
  removeSearchKey: (principal: Principal, provider: string) => unknown;
  managedConnections: (principal: Principal) => unknown;
  changeManagedConnection: (principal: Principal, input: unknown) => Promise<unknown>;
  mcpServers: (principal: Principal) => unknown;
  changeMcpServer: (principal: Principal, input: unknown) => Promise<unknown>;
  outsideServices: (principal: Principal) => unknown;
  homeAssistant: (principal: Principal) => unknown;
  connectHomeAssistant: (
    principal: Principal,
    change: { url: string; token: string },
  ) => Promise<unknown>;
  removeHomeAssistant: (principal: Principal) => unknown;
  appleHealth: (principal: Principal) => unknown;
  configureAppleHealth: (principal: Principal, input: Record<string, unknown>) => unknown;
  rotateAppleHealthWebhook: (principal: Principal) => unknown;
  revokeAppleHealthWebhook: (principal: Principal) => unknown;
  disconnectAppleHealth: (principal: Principal, input: { deleteData?: boolean }) => unknown;
  syncAppleHealthPages: (principal: Principal, input: unknown) => unknown;
  rebaseAppleHealthCheckpoint: (
    principal: Principal,
    input: { deviceId: string; sampleType: string; newAnchor: string | null },
  ) => unknown;
  whatsapp: (principal: Principal) => unknown;
  pairWhatsApp: (
    principal: Principal,
    input: { ownerPhone: string; mode?: 'qr' | 'code'; botPhone?: string },
  ) => Promise<unknown>;
  setWhatsAppRecipient: (
    principal: Principal,
    input: { ownerPhone?: string; defaultBotId?: string | null },
  ) => unknown;
  testWhatsApp: (principal: Principal) => Promise<unknown>;
  disconnectWhatsApp: (principal: Principal, input: { logout?: boolean }) => Promise<unknown>;
  doctor: (
    principal: Principal,
    query: { status: string | null; cursor: string | null },
  ) => unknown;
  doctorCase: (principal: Principal, id: string) => unknown;
  runDoctor: (principal: Principal) => Promise<unknown>;
  setDoctor: (
    principal: Principal,
    change:
      | { enabled: boolean; expectedRevision?: number | undefined }
      | { nightlyTime: string; expectedRevision?: number | undefined },
  ) => unknown;
  skipDoctorRetry: (principal: Principal, chatId: string, actionId: string) => unknown;
  mediaImage: (query: { u: string; s: string }) => Promise<ImageAnswer>;
  mediaFavicon?: (query: { h: string; s: string }) => Promise<ImageAnswer>;
  htmlCard: (
    principal: Principal,
    chatId: string,
    query: { call: string; theme?: string | undefined; accent?: string | undefined },
  ) => Promise<CardAnswer | null>;
};

export type SpokenAnswer =
  | { browser: true; reason?: string | null }
  | { browser?: false; type: string; bytes: Buffer; provider: string };
export type ImageAnswer = { type: string; bytes: Buffer; name: string };
export type CardAnswer = { document: Buffer; csp: string };
