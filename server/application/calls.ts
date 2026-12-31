import {
  AccountCallsUpdate,
  AccountCallsUpdated,
  BotCallsList,
  BotCallsUpdate,
  BotCallsUpdated,
  BotVoiceUpdate,
  BotVoiceUpdated,
  CallActiveRead,
  CallAnswer,
  CallAnswered,
  CallDeviceInput,
  CallEndInput,
  CallRead,
  CallStart,
  CallStarted,
  CallUpdated,
} from '../../contracts/index.ts';
import type { z } from 'zod';
import type { Principal } from '../access/index.ts';
import { ApplicationFailure } from '../access/index.ts';
import type { Calls } from '../notifications/index.ts';
import type { Voice } from '../voice/index.ts';

export type CallsApplicationDependencies = {
  assertPrincipal: (principal: Principal) => Promise<void>;
  calls: Calls;
  voice?: Pick<Voice, 'setBotVoice'> | null;
  onVoiceChanged?: (account: string, botId: string) => void;
  canSeeBot: (account: string, botId: string) => boolean;
  canSeeChat: (account: string, chatId: string) => boolean;
  botName: (botId: string) => string;
  ensureDeskChat: (account: string, botId: string) => Promise<string>;
};

export function createCallsApplication(deps: CallsApplicationDependencies) {
  async function session(principal: Principal) {
    await deps.assertPrincipal(principal);
    if (principal.token)
      throw new ApplicationFailure(
        'operation_denied',
        'A token cannot place or manage calls. Sign in to the app.',
      );
  }

  function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
    const result = schema.safeParse(input);
    if (!result.success)
      throw new ApplicationFailure('invalid_input', 'Send a valid call request.');
    return result.data;
  }

  function validCallId(callId: string): string {
    if (!/^[0-9a-f-]{36}$/i.test(callId))
      throw new ApplicationFailure('not_found', 'Call not found.');
    return callId;
  }

  return {
    callsAvailable: () => true,
    async readActiveCall(principal: Principal) {
      await session(principal);
      return CallActiveRead.parse({ call: deps.calls.active(principal.account) });
    },
    async readCall(principal: Principal, callId: string) {
      await session(principal);
      const detail = deps.calls.readDetail(principal.account, validCallId(callId));
      if (!detail) throw new ApplicationFailure('not_found', 'Call not found.');
      return CallRead.parse(detail);
    },
    async startCall(principal: Principal, input: unknown) {
      await session(principal);
      const body = parse(CallStart, input);
      if (!deps.canSeeBot(principal.account, body.botId))
        throw new ApplicationFailure('not_found', 'Bot not found.');
      const chatId = body.chatId ?? (await deps.ensureDeskChat(principal.account, body.botId));
      if (!deps.canSeeChat(principal.account, chatId))
        throw new ApplicationFailure('not_found', 'Conversation not found.');
      const started = deps.calls.startUserCall({
        account: principal.account,
        botId: body.botId,
        botName: deps.botName(body.botId),
        chatId,
        deviceId: body.deviceId ?? null,
      });
      if ('conflict' in started)
        throw new ApplicationFailure(
          'idempotency_conflict',
          'Another call is already active on this account.',
        );
      return CallStarted.parse({ call: started.call });
    },
    async ringingCall(principal: Principal, callId: string, input: unknown) {
      await session(principal);
      parse(CallDeviceInput, input);
      const result = deps.calls.reportRinging(principal.account, validCallId(callId));
      if (!result) throw new ApplicationFailure('not_found', 'Call not found.');
      return CallUpdated.parse(result);
    },
    async answerCall(principal: Principal, callId: string, input: unknown) {
      await session(principal);
      const body = parse(CallAnswer, input);
      const result = deps.calls.answer(principal.account, validCallId(callId), body.deviceId);
      if (!result) throw new ApplicationFailure('not_found', 'Call not found.');
      return CallAnswered.parse(result);
    },
    async declineCall(principal: Principal, callId: string, input: unknown) {
      await session(principal);
      parse(CallDeviceInput, input);
      const result = deps.calls.decline(principal.account, validCallId(callId));
      if (!result) throw new ApplicationFailure('not_found', 'Call not found.');
      return CallUpdated.parse(result);
    },
    async unansweredCall(principal: Principal, callId: string, input: unknown) {
      await session(principal);
      parse(CallDeviceInput, input);
      const result = deps.calls.unanswered(principal.account, validCallId(callId));
      if (!result) throw new ApplicationFailure('not_found', 'Call not found.');
      return CallUpdated.parse(result);
    },
    async endCall(principal: Principal, callId: string, input: unknown) {
      await session(principal);
      const body = parse(CallEndInput, input);
      const result = deps.calls.end(principal.account, validCallId(callId), body.reason);
      if (!result) throw new ApplicationFailure('not_found', 'Call not found.');
      return CallUpdated.parse(result);
    },
    async updateAccountCalls(principal: Principal, input: unknown) {
      await session(principal);
      const body = parse(AccountCallsUpdate, input);
      return AccountCallsUpdated.parse(deps.calls.setAccountCalls(principal.account, body.on));
    },
    async updateBotCalls(principal: Principal, botId: string, input: unknown) {
      await session(principal);
      const body = parse(BotCallsUpdate, input);
      if (!deps.canSeeBot(principal.account, botId))
        throw new ApplicationFailure('not_found', 'Bot not found.');
      return BotCallsUpdated.parse(
        deps.calls.setBotCalls(principal.account, botId, body.onNeedsYou),
      );
    },
    async listBotCalls(principal: Principal, botId: string) {
      await session(principal);
      if (!deps.canSeeBot(principal.account, botId))
        throw new ApplicationFailure('not_found', 'Bot not found.');
      return BotCallsList.parse({
        calls: deps.calls.recentForBot(principal.account, botId, 10),
      });
    },
    async updateBotVoice(principal: Principal, botId: string, input: unknown) {
      await session(principal);
      const body = parse(BotVoiceUpdate, input);
      if (!deps.canSeeBot(principal.account, botId))
        throw new ApplicationFailure('not_found', 'Bot not found.');
      if (!deps.voice) throw new ApplicationFailure('unavailable', 'Voice is unavailable.');
      let updated: { botId: string; voice: string | null };
      try {
        updated = deps.voice.setBotVoice(principal.account, botId, body.voice);
      } catch (error) {
        throw new ApplicationFailure(
          'invalid_input',
          error instanceof Error ? error.message : 'Invalid voice.',
        );
      }
      deps.onVoiceChanged?.(principal.account, botId);
      return BotVoiceUpdated.parse(updated);
    },
  };
}

export type CallsApplication = ReturnType<typeof createCallsApplication>;
