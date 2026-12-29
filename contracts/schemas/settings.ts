import { z } from 'zod';
import { NoBody } from './computers.ts';

export { NoBody };
export const ConnectorRecheck = z.strictObject({
  workerId: z.string().min(1).max(200),
  email: z.email(),
  service: z.enum(['drive', 'calendar', 'sheets']),
});
export const ConnectorDismiss = z.strictObject({
  workerId: z.string().min(1).max(200),
  email: z.email(),
});
export { ConnectorRechecked, ConnectorDismissed } from './connector-checks.ts';
export { Doctor, DoctorCase, DoctorRan, DoctorSettingsSaved, DoctorSkipped } from './doctor.ts';
export { TimezoneSaved, ViewSettings } from './general-settings.ts';
export {
  SettingCard,
  SettingCardCancelled,
  PreferenceChanged,
  PreferenceUndone,
  BotsModelApplied,
  QuestionAnswered,
  OnboardingStepped,
} from './settings-interactions.ts';
export {
  ManagedConnections,
  ManagedConnectionChange,
  ManagedConnectionReceipt,
} from './managed-connectors.ts';
export { McpServers, McpServerChange, McpServerReceipt } from './mcp-connectors.ts';
export { Connection } from './connection.ts';
export { WebSearch } from './web-search.ts';
export { HomeAssistant } from './home-assistant.ts';
export { Voice, Transcript, BrowserVoice, VoicePrepared } from './voice.ts';
export { OutsideServices } from './outside-services.ts';

export const SETTINGS_OPERATIONS = [
  'connector.recheck',
  'connection.read',
  'timezone.set',
  'view_settings.set',
  'setting_card.answer',
  'setting_card.cancel',
  'preference.change',
  'preference.undo',
  'preference.bots_model',
  'preference.bots_model.undo',
  'question.answer',
  'onboarding.step',
  'voice.read',
  'voice.settings',
  'voice.key.set',
  'voice.key.remove',
  'voice.provider.save',
  'voice.provider.remove',
  'voice.transcribe',
  'voice.speak',
  'voice.prepare',
  'web_search.read',
  'web_search.key.set',
  'web_search.key.remove',
  'managed_connections.read',
  'managed_connections.change',
  'mcp_servers.read',
  'mcp_servers.change',
  'home_assistant.read',
  'home_assistant.connect',
  'home_assistant.remove',
  'outside_services.read',
  'doctor.read',
  'doctor.case',
  'doctor.run',
  'doctor.settings',
  'doctor.skip',
  'media_image.read',
  'media_favicon.read',
  'html_card.read',
] as const;

const Revision = z.number().int().nonnegative().safe();
const Words = z.string().min(1).max(200);

export const TimezoneSet = z.strictObject({ timezone: z.string().min(1).max(100) });
export const ViewSettingsSet = z.strictObject({ nerdView: z.boolean() });
export const SettingCardAnswer = z.union([
  z.strictObject({ timezone: z.string().min(1).max(100) }),
  z.strictObject({ applied: z.literal(true) }),
]);

export const PreferenceChange = z.strictObject({
  botId: Words,
  chatId: Words.optional(),
  setting: z.string().min(1).max(60),
  value: z.unknown(),
  expectedRevision: Revision.optional(),
});
export const PreferenceUndo = z.strictObject({
  botId: Words,
  chatId: Words.optional(),
  id: Revision,
  expectedRevision: Revision,
});

export const BotsModelApply = z.strictObject({
  provider: Words,
  model: Words,
});
export const BotsModelUndo = z.strictObject({ id: Revision, expectedRevision: Revision });

export const QuestionAnswer = z.strictObject({
  fingerprint: z.string().min(1).max(200),
  expectedRevision: Revision,
  action: z.enum(['answer', 'back', 'cancel']),
  answer: z.string().max(1000).optional(),
});
export const OnboardingStep = z.strictObject({
  botId: Words,
  expectedRevision: Revision,
  action: z.enum(['answer', 'skip', 'back', 'pause', 'resume', 'edit', 'reconcile', 'save']),
  answer: z.string().max(1000).optional(),
  expectedResponsibilityRevision: Revision.optional(),
});

export const VoiceSettings = z.strictObject({
  sttProvider: z.string().min(1).max(100).optional(),
  ttsEngine: z.string().min(1).max(100).optional(),
  callEngine: z.string().min(1).max(100).optional(),
  voice: z.string().min(1).max(100).optional(),
  speed: z.number().optional(),
  autoRead: z.boolean().optional(),
  sttFallback: z.string().min(1).max(100).nullable().optional(),
  ttsFallback: z.string().min(1).max(100).nullable().optional(),
  callFallback: z.string().min(1).max(100).nullable().optional(),
  language: z.string().min(1).max(40).optional(),
});
export const VoiceKey = z.strictObject({ provider: Words, key: z.string().min(1).max(12_000) });
export const VoiceKeyRemove = z.strictObject({ provider: Words });
export const VoiceProviderSave = z.strictObject({
  provider: Words,
  config: z.record(z.string(), z.string()),
  token: z.string().min(1).max(300).optional(),
});
export const VoiceProviderRemove = z.strictObject({ provider: Words });
export const VoiceTranscribeQuery = z.strictObject({
  chat: Words.optional(),
  provider: Words.optional(),
});
export const VoiceSpeakQuery = z.strictObject({ chat: Words.optional() });
const CuratedVoice = z.enum([
  'aura-2-thalia-en',
  'aura-2-andromeda-en',
  'aura-2-apollo-en',
  'aura-2-orion-en',
  'aura-asteria-en',
]);
export const VoiceSpeak = z.strictObject({
  text: z.string().min(1).max(20_000),
  provider: Words.optional(),
  voice: CuratedVoice.optional(),
});
export const VoicePrepareQuery = z.strictObject({ chat: Words.optional() });
export const VoicePrepare = z.strictObject({
  text: z.string().min(1).max(40_000),
  mode: z.enum(['full', 'block']).optional(),
});

export const WebSearchKey = z.union([
  z.strictObject({ provider: Words, key: z.string().min(1).max(2000) }),
  z.strictObject({ provider: z.literal('treg'), enabled: z.boolean() }),
]);
export const WebSearchKeyRemove = z.strictObject({ provider: Words });

export const HomeAssistantConnect = z.strictObject({
  url: z.string().min(1).max(500),
  token: z.string().min(1).max(2000),
});

export const DoctorQuery = z.strictObject({
  status: z.string().min(1).max(40).optional(),
  cursor: z.string().min(1).max(20).optional(),
});
export const DoctorCaseQuery = z.strictObject({ id: z.string().min(1).max(200) });
export const DoctorSettingsSet = z.union([
  z.strictObject({ enabled: z.boolean(), expectedRevision: Revision.optional() }),
  z.strictObject({ nightlyTime: z.string().min(1).max(10), expectedRevision: Revision.optional() }),
]);
export const DoctorSkip = z.strictObject({ actionId: z.string().min(1).max(160) });

export const MediaImageQuery = z.strictObject({
  u: z.string().min(1).max(4000),
  s: z.string().min(1).max(200),
  dl: z.literal('1').optional(),
});
export const MediaFaviconQuery = z.strictObject({
  h: z.string().min(1).max(253),
  s: z.string().min(1).max(200),
});
export const HtmlCardQuery = z.strictObject({
  call: Words,
  theme: z.string().max(20).optional(),
  accent: z.string().max(20).optional(),
});

export const VOICE_MAX_AUDIO_BYTES = 8 * 1024 * 1024;
