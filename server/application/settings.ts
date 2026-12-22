import {
  BotsModelApplied,
  BotsModelApply,
  BotsModelUndo,
  Connection,
  Doctor,
  DoctorCase,
  DoctorCaseQuery,
  DoctorQuery,
  DoctorRan,
  DoctorSettingsSaved,
  DoctorSettingsSet,
  DoctorSkip,
  DoctorSkipped,
  HomeAssistant,
  HomeAssistantConnect,
  OutsideServices,
  NoBody,
  OnboardingStep,
  OnboardingStepped,
  PreferenceChange,
  PreferenceChanged,
  PreferenceUndo,
  PreferenceUndone,
  QuestionAnswer,
  QuestionAnswered,
  SettingCard,
  SettingCardAnswer,
  SettingCardCancelled,
  TimezoneSaved,
  TimezoneSet,
  ViewSettings,
  ViewSettingsSet,
  WebSearch,
  WebSearchKey,
  WebSearchKeyRemove,
} from '../../contracts/index.ts';
import {
  ConnectorDismiss,
  ConnectorDismissed,
  ConnectorRecheck,
  ConnectorRechecked,
} from '../../contracts/index.ts';

import type { Principal } from '../access/index.ts';
import { ApplicationFailure, requireBot } from '../access/index.ts';
import { parseInput, sessionOnly, wholeAccountRead } from './refusals.ts';
import type { SettingsDependencies } from './settings-types.ts';
import { createSettingsOperations, serviceFailure, SHAPE } from './settings-operations.ts';
import { createMediaSettingsApplication } from './settings-media.ts';
import { createConnectorSettingsApplication } from './settings-connectors.ts';
import { createVoiceSettingsApplication } from './settings-voice.ts';
export type {
  SettingsDependencies,
  SpokenAnswer,
  ImageAnswer,
  CardAnswer,
} from './settings-types.ts';
export { serviceFailure } from './settings-operations.ts';
export function createSettingsApplication(deps: SettingsDependencies) {
  const { write, view, doctorOwner, nothing, account, preference } = createSettingsOperations(deps);
  return {
    recheckConnector: (principal: Principal, input: unknown) =>
      write(
        principal,
        'check the connector',
        '{workerId, email, service}',
        ConnectorRecheck,
        input,
        ConnectorRechecked,
        account('inspect'),
        (change) => deps.recheckConnector(principal, change),
      ),
    dismissConnector: (principal: Principal, input: unknown) =>
      write(
        principal,
        'dismiss the connector check',
        '{workerId, email}',
        ConnectorDismiss,
        input,
        ConnectorDismissed,
        account('configuration'),
        (change) => deps.dismissConnector(principal, change),
      ),
    readConnection: (principal: Principal) =>
      view(principal, 'read the connection', Connection, () => deps.connection(principal)),
    setTimezone: (principal: Principal, input: unknown) =>
      write(
        principal,
        'change the timezone',
        SHAPE.timezone,
        TimezoneSet,
        input,
        TimezoneSaved,
        preference('timezone'),
        (change) => deps.setTimezone(change),
      ),
    setViewSettings: (principal: Principal, input: unknown) =>
      write(
        principal,
        'change the view',
        SHAPE.view,
        ViewSettingsSet,
        input,
        ViewSettings,
        account('configuration'),
        (change) => deps.setView(principal, change),
      ),
    answerSettingCard: (principal: Principal, chatId: string, cardId: string, input: unknown) =>
      write(
        principal,
        'answer a setting card',
        SHAPE.card,
        SettingCardAnswer,
        input,
        SettingCard,
        (change) => {
          deps.seeChat(principal, chatId);
          if ('timezone' in change) deps.effect('preference', 'timezone', { chatId });
        },
        (change) => deps.answerSettingCard(chatId, cardId, change),
      ),
    async cancelSettingCard(principal: Principal, chatId: string, cardId: string, input: unknown) {
      parseInput(NoBody, input, SHAPE.none);
      await deps.assertPrincipal(principal);
      deps.seeChat(principal, chatId);
      requireBot(principal, 'chat', deps.botOfChat(chatId), 'Chat');
      deps.effect('cancel', undefined, { chatId });
      let result: unknown;
      try {
        result = deps.cancelSettingCard(chatId, cardId);
      } catch (error) {
        return serviceFailure(error);
      }
      await deps.assertPrincipal(principal);
      return SettingCardCancelled.parse(result);
    },
    changePreference: (principal: Principal, input: unknown) =>
      write(
        principal,
        'change a preference',
        SHAPE.preference,
        PreferenceChange,
        input,
        PreferenceChanged,
        nothing,
        (change) => deps.changePreference(principal, change),
      ),
    undoPreference: (principal: Principal, input: unknown) =>
      write(
        principal,
        'undo a preference',
        SHAPE.undo,
        PreferenceUndo,
        input,
        PreferenceUndone,
        nothing,
        (change) => deps.undoPreference(principal, change),
      ),
    applyBotsModel: (principal: Principal, input: unknown) =>
      write(
        principal,
        'change the model of every bot',
        SHAPE.botsModel,
        BotsModelApply,
        input,
        BotsModelApplied,
        nothing,
        (change) => deps.applyBotsModel(principal, change),
      ),
    undoBotsModel: (principal: Principal, input: unknown) =>
      write(
        principal,
        'undo the model change for every bot',
        SHAPE.botsUndo,
        BotsModelUndo,
        input,
        PreferenceUndone,
        nothing,
        (change) => deps.undoBotsModel(principal, change),
      ),
    async answerQuestion(principal: Principal, chatId: string, questionId: string, input: unknown) {
      const change = parseInput(QuestionAnswer, input, SHAPE.question);
      await deps.assertPrincipal(principal);
      deps.seeChat(principal, chatId);
      requireBot(principal, 'chat', deps.botOfChat(chatId), 'Chat');
      deps.effect('task_data', undefined, { chatId });
      let result: unknown;
      try {
        result = deps.answerQuestion(chatId, questionId, change);
      } catch (error) {
        return serviceFailure(error);
      }
      await deps.assertPrincipal(principal);
      return QuestionAnswered.parse(result);
    },
    stepOnboarding: (principal: Principal, chatId: string, input: unknown) =>
      write(
        principal,
        'set a bot up',
        SHAPE.onboarding,
        OnboardingStep,
        input,
        OnboardingStepped,
        () => {
          deps.seeChat(principal, chatId);
          deps.effect('configuration', undefined, { chatId });
        },
        (change) => deps.stepOnboarding(principal, chatId, change),
      ),

    ...createVoiceSettingsApplication(deps),

    readWebSearch: (principal: Principal) =>
      view(principal, 'read the web search settings', WebSearch, () => deps.webSearch(principal)),
    setSearchKey: (principal: Principal, input: unknown) =>
      write(
        principal,
        'add a search key',
        SHAPE.searchKey,
        WebSearchKey,
        input,
        WebSearch,
        account('account'),
        (change) => deps.setSearchKey(principal, change),
      ),
    removeSearchKey: (principal: Principal, input: unknown) =>
      write(
        principal,
        'remove a search key',
        SHAPE.provider,
        WebSearchKeyRemove,
        input,
        WebSearch,
        account('authority_reduction'),
        (change) => deps.removeSearchKey(principal, change.provider),
      ),

    ...createConnectorSettingsApplication(deps, { view, write }),
    readOutsideServices: (principal: Principal) =>
      view(principal, 'read the list of outside services', OutsideServices, () =>
        deps.outsideServices(principal),
      ),
    readHomeAssistant: (principal: Principal) =>
      view(principal, 'read the Home Assistant connection', HomeAssistant, () =>
        deps.homeAssistant(principal),
      ),
    connectHomeAssistant: (principal: Principal, input: unknown) =>
      write(
        principal,
        'connect Home Assistant',
        SHAPE.home,
        HomeAssistantConnect,
        input,
        HomeAssistant,
        account('account'),
        (change) => deps.connectHomeAssistant(principal, change),
      ),
    removeHomeAssistant: (principal: Principal, input: unknown) =>
      write(
        principal,
        'disconnect Home Assistant',
        SHAPE.none,
        NoBody,
        input,
        HomeAssistant,
        account('authority_reduction'),
        () => deps.removeHomeAssistant(principal),
      ),

    async readDoctor(principal: Principal, query: Record<string, string | undefined>) {
      const parsed = parseInput(DoctorQuery, query, '?status=<status>&cursor=<cursor>');
      await deps.assertPrincipal(principal);
      doctorOwner(principal);
      wholeAccountRead(principal, 'the doctor');
      let result: unknown;
      try {
        result = deps.doctor(principal, {
          status: parsed.status ?? null,
          cursor: parsed.cursor ?? null,
        });
      } catch (error) {
        return serviceFailure(error);
      }
      await deps.assertPrincipal(principal);
      return Doctor.parse(result);
    },
    async readDoctorCase(principal: Principal, query: Record<string, string | undefined>) {
      const parsed = parseInput(DoctorCaseQuery, query, '?id=<case>');
      await deps.assertPrincipal(principal);
      doctorOwner(principal);
      wholeAccountRead(principal, 'the doctor');
      let result: unknown;
      try {
        result = deps.doctorCase(principal, parsed.id);
      } catch (error) {
        return serviceFailure(error);
      }
      await deps.assertPrincipal(principal);
      return DoctorCase.parse(result);
    },
    runDoctor: (principal: Principal, input: unknown) => {
      doctorOwner(principal);
      return write(
        principal,
        'run the doctor',
        SHAPE.none,
        NoBody,
        input,
        DoctorRan,
        account('memory', 'remember'),
        () => deps.runDoctor(principal),
      );
    },
    setDoctor: (principal: Principal, input: unknown) => {
      doctorOwner(principal);
      return write(
        principal,
        'change the doctor',
        SHAPE.doctorSettings,
        DoctorSettingsSet,
        input,
        DoctorSettingsSaved,
        preference(),
        (change) => deps.setDoctor(principal, change),
      );
    },
    async skipDoctorRetry(principal: Principal, chatId: string, input: unknown) {
      doctorOwner(principal);
      const change = parseInput(DoctorSkip, input, SHAPE.skip);
      await deps.assertPrincipal(principal);
      deps.seeChat(principal, chatId);
      requireBot(principal, 'chat', deps.botOfChat(chatId), 'Chat');
      deps.sendIn(principal, chatId);
      deps.effect('cancel', undefined, { chatId });
      let result: unknown;
      try {
        result = deps.skipDoctorRetry(principal, chatId, change.actionId);
      } catch (error) {
        return serviceFailure(error);
      }
      await deps.assertPrincipal(principal);
      return DoctorSkipped.parse(result);
    },

    ...createMediaSettingsApplication(deps),
  };
}
export type SettingsApplication = ReturnType<typeof createSettingsApplication>;
