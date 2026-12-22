import { getV1, postV1 } from '@/data/api';
import {
  parseConnectorDismissed,
  parseConnectorRechecked,
  parseSettingCard,
  parseSettingCardCancelled,
  parsePreferenceChanged,
  parsePreferenceUndone,
  parseBotsModelApplied,
  parseQuestionAnswered,
  parseOnboardingStepped,
  parseDoctor,
  parseDoctorCase,
  parseDoctorRan,
  parseDoctorSettingsSaved,
  parseDoctorSkipped,
  parseConnection,
  parseVoice,
  parseWebSearch,
  parseHomeAssistant,
  parseOutsideServices,
  parseTimezoneSaved,
  parseViewSettings,
} from '../../../contracts/generated/client.generated.mjs';
import type {
  BotsModelApply,
  BotsModelUndo,
  ConnectorDismiss,
  ConnectorRecheck,
  DoctorSettingsSet,
  HomeAssistantConnect,
  OnboardingStep,
  PreferenceChange,
  PreferenceUndo,
  QuestionAnswer,
  SettingCardAnswer,
  TimezoneSet,
  ViewSettingsSet,
  VoiceKey,
  VoiceKeyRemove,
  VoiceProviderRemove,
  VoiceProviderSave,
  VoiceSettings,
  WebSearchKey,
  WebSearchKeyRemove,
} from '../../../contracts/generated/api-types.generated.ts';

const part = encodeURIComponent;
const chat = (chatId: string) => `/api/v1/chats/${part(chatId)}`;

export const recheckConnector = (input: ConnectorRecheck) =>
  postV1('/api/v1/connectors/check', input).then(parseConnectorRechecked);
export const dismissConnector = (input: ConnectorDismiss) =>
  postV1('/api/v1/connectors/check/dismiss', input).then(parseConnectorDismissed);

export const readConnection = (signal?: AbortSignal) =>
  getV1('/api/v1/settings/connection', signal).then(parseConnection);
export const setTimezone = (input: TimezoneSet) =>
  postV1('/api/v1/settings/timezone', input).then(parseTimezoneSaved);
export const setViewSettings = (input: ViewSettingsSet) =>
  postV1('/api/v1/settings/view', input).then(parseViewSettings);
export const answerSettingCard = (chatId: string, cardId: string, input: SettingCardAnswer) =>
  postV1(`${chat(chatId)}/setting-cards/${part(cardId)}/answer`, input).then(parseSettingCard);
export const cancelSettingCard = (chatId: string, cardId: string) =>
  postV1(`${chat(chatId)}/setting-cards/${part(cardId)}/cancel`, {}).then(
    parseSettingCardCancelled,
  );

export const changePreference = (input: PreferenceChange) =>
  postV1('/api/v1/preferences/change', input).then(parsePreferenceChanged);
export const undoPreference = (input: PreferenceUndo) =>
  postV1('/api/v1/preferences/undo', input).then(parsePreferenceUndone);
export const applyBotsModel = (input: BotsModelApply) =>
  postV1('/api/v1/preferences/bots-model', input).then(parseBotsModelApplied);
export const undoBotsModel = (input: BotsModelUndo) =>
  postV1('/api/v1/preferences/bots-model/undo', input).then(parsePreferenceUndone);
export const answerQuestion = (chatId: string, questionId: string, input: QuestionAnswer) =>
  postV1(`${chat(chatId)}/questions/${part(questionId)}/answer`, input).then(parseQuestionAnswered);
export const stepOnboarding = (chatId: string, input: OnboardingStep) =>
  postV1(`${chat(chatId)}/onboarding`, input).then(parseOnboardingStepped);

export const readVoice = (signal?: AbortSignal) => getV1('/api/v1/voice', signal).then(parseVoice);
export const setVoiceSettings = (input: VoiceSettings) =>
  postV1('/api/v1/voice/settings', input).then(parseVoice);
export const setVoiceKey = (input: VoiceKey) =>
  postV1('/api/v1/voice/keys', input).then(parseVoice);
export const removeVoiceKey = (input: VoiceKeyRemove) =>
  postV1('/api/v1/voice/keys/remove', input).then(parseVoice);
export const saveVoiceProvider = (input: VoiceProviderSave) =>
  postV1('/api/v1/voice/providers', input).then(parseVoice);
export const removeVoiceProvider = (input: VoiceProviderRemove) =>
  postV1('/api/v1/voice/providers/remove', input).then(parseVoice);

export const readWebSearch = (signal?: AbortSignal) =>
  getV1('/api/v1/web-search', signal).then(parseWebSearch);
export const setSearchKey = (input: WebSearchKey) =>
  postV1('/api/v1/web-search/key', input).then(parseWebSearch);
export const removeSearchKey = (input: WebSearchKeyRemove) =>
  postV1('/api/v1/web-search/key/remove', input).then(parseWebSearch);

export const readOutsideServices = (signal?: AbortSignal) =>
  getV1('/api/v1/outside-services', signal).then(parseOutsideServices);

export const readHomeAssistant = (signal?: AbortSignal) =>
  getV1('/api/v1/home-assistant', signal).then(parseHomeAssistant);
export const connectHomeAssistant = (input: HomeAssistantConnect) =>
  postV1('/api/v1/home-assistant/connect', input).then(parseHomeAssistant);
export const removeHomeAssistant = () =>
  postV1('/api/v1/home-assistant/remove', {}).then(parseHomeAssistant);

export const readDoctor = (query: string, signal?: AbortSignal) =>
  getV1(query ? `/api/v1/doctor?${query}` : '/api/v1/doctor', signal).then(parseDoctor);
export const readDoctorCase = (id: string, signal?: AbortSignal) =>
  getV1(`/api/v1/doctor/case?id=${part(id)}`, signal).then(parseDoctorCase);
export const runDoctor = () => postV1('/api/v1/doctor/run', {}).then(parseDoctorRan);
export const setDoctor = (input: DoctorSettingsSet) =>
  postV1('/api/v1/doctor/settings', input).then(parseDoctorSettingsSaved);
export const skipDoctorRetry = (chatId: string, actionId: string) =>
  postV1(`${chat(chatId)}/doctor/skip`, { actionId }).then(parseDoctorSkipped);
