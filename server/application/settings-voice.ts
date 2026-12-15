import {
  BrowserVoice,
  Transcript,
  Voice,
  VoiceKey,
  VoiceKeyRemove,
  VoicePrepare,
  VoicePrepared,
  VoicePrepareQuery,
  VoiceProviderRemove,
  VoiceProviderSave,
  VoiceSettings,
  VoiceSpeak,
  VoiceSpeakQuery,
  VoiceTranscribeQuery,
} from '../../contracts/index.ts';
import type { Principal } from '../access/index.ts';
import { ApplicationFailure } from '../access/index.ts';
import { parseInput, sessionOnly } from './refusals.ts';
import { createSettingsOperations, serviceFailure, SHAPE } from './settings-operations.ts';
import type { SettingsDependencies, SpokenAnswer } from './settings-types.ts';

export function createVoiceSettingsApplication(deps: SettingsDependencies) {
  const { write, view, account, preference } = createSettingsOperations(deps);
  return {
    readVoice: (principal: Principal) =>
      view(principal, 'read the speech settings', Voice, () => deps.voice(principal)),
    setVoiceSettings: (principal: Principal, input: unknown) =>
      write(
        principal,
        'change the speech settings',
        SHAPE.voiceSettings,
        VoiceSettings,
        input,
        Voice,
        preference(),
        (change) => deps.configureVoice(principal, change),
      ),
    setVoiceKey: (principal: Principal, input: unknown) =>
      write(
        principal,
        'add a speech key',
        SHAPE.voiceKey,
        VoiceKey,
        input,
        Voice,
        account('account'),
        (change) => deps.setVoiceKey(principal, change),
      ),
    removeVoiceKey: (principal: Principal, input: unknown) =>
      write(
        principal,
        'remove a speech key',
        SHAPE.provider,
        VoiceKeyRemove,
        input,
        Voice,
        account('authority_reduction'),
        (change) => deps.removeVoiceKey(principal, change.provider),
      ),
    saveVoiceProvider: (principal: Principal, input: unknown) =>
      write(
        principal,
        'set up a speech server',
        SHAPE.voiceProvider,
        VoiceProviderSave,
        input,
        Voice,
        account('account'),
        (change) => deps.saveVoiceProvider(principal, change),
      ),
    removeVoiceProvider: (principal: Principal, input: unknown) =>
      write(
        principal,
        'remove a speech server',
        SHAPE.provider,
        VoiceProviderRemove,
        input,
        Voice,
        account('authority_reduction'),
        (change) => deps.removeVoiceProvider(principal, change.provider),
      ),
    async transcribe(
      principal: Principal,
      input: {
        query: Record<string, string>;
        context: string | undefined;
        bytes: Buffer<ArrayBuffer>;
        type: string | undefined;
        signal?: AbortSignal;
      },
    ) {
      const query = parseInput(VoiceTranscribeQuery, input.query, '?chat=<id>&provider=<id>');
      await deps.assertPrincipal(principal);
      sessionOnly(principal, 'use speech');
      if (input.context !== principal.context)
        throw new ApplicationFailure(
          'idempotency_conflict',
          'Account session changed. Refresh before using voice.',
        );
      if (query.chat !== undefined) deps.seeChat(principal, query.chat);
      let result: unknown;
      try {
        result = await deps.transcribe(principal, {
          bytes: input.bytes,
          type: input.type,
          provider: query.provider ?? null,
          chatId: query.chat ?? null,
          signal: input.signal,
        });
      } catch (error) {
        return serviceFailure(error);
      }
      await deps.assertPrincipal(principal);
      return Transcript.parse(result);
    },
    async speak(
      principal: Principal,
      input: {
        query: Record<string, string>;
        context: string | undefined;
        body: unknown;
        signal?: AbortSignal;
      },
    ): Promise<SpokenAnswer> {
      const query = parseInput(VoiceSpeakQuery, input.query, '?chat=<id>');
      const change = parseInput(VoiceSpeak, input.body, SHAPE.speak);
      await deps.assertPrincipal(principal);
      sessionOnly(principal, 'use speech');
      if (input.context !== principal.context)
        throw new ApplicationFailure(
          'idempotency_conflict',
          'Account session changed. Refresh before using voice.',
        );
      if (query.chat !== undefined) deps.seeChat(principal, query.chat);
      let result: SpokenAnswer;
      try {
        result = await deps.speak(principal, {
          text: change.text,
          provider: change.provider ?? null,
          voice: change.voice ?? null,
          chatId: query.chat ?? null,
          signal: input.signal,
        });
      } catch (error) {
        return serviceFailure(error);
      }
      await deps.assertPrincipal(principal);
      return 'browser' in result && result.browser ? BrowserVoice.parse(result) : result;
    },
    async prepareVoice(
      principal: Principal,
      input: {
        query: Record<string, string>;
        context: string | undefined;
        body: unknown;
        signal?: AbortSignal;
      },
    ) {
      const query = parseInput(VoicePrepareQuery, input.query, '?chat=<id>');
      const change = parseInput(VoicePrepare, input.body, SHAPE.prepareVoice);
      await deps.assertPrincipal(principal);
      sessionOnly(principal, 'use speech');
      if (input.context !== principal.context)
        throw new ApplicationFailure(
          'idempotency_conflict',
          'Account session changed. Refresh before using voice.',
        );
      if (query.chat !== undefined) deps.seeChat(principal, query.chat);
      let result: unknown;
      try {
        result = await deps.prepareVoice(principal, {
          text: change.text,
          mode: change.mode ?? 'full',
          chatId: query.chat ?? null,
          signal: input.signal,
        });
      } catch (error) {
        return serviceFailure(error);
      }
      await deps.assertPrincipal(principal);
      return VoicePrepared.parse(result);
    },
  };
}
