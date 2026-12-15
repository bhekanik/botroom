import {
  AgentPhoneSignUpInput,
  AgentPhoneSignUpReceipt,
  AgentPhoneVerifyInput,
  OutboundCallControl,
  OutboundCallControlled,
  OutboundCallList,
  OutboundCallRecord,
  OutboundCallRefresh,
  OutboundPhoneKeyRemove,
  OutboundPhoneKeySet,
  OutboundPhoneNumberList,
  OutboundPhoneSettings,
  OutboundPhoneSettingsUpdate,
} from '../../contracts/index.ts';
import type { z } from 'zod';
import type { Principal } from '../access/index.ts';
import { ApplicationFailure } from '../access/index.ts';
import type { OutboundPhone } from '../voice/index.ts';

export type OutboundPhoneApplicationDependencies = {
  assertPrincipal: (principal: Principal) => Promise<void>;
  outboundPhone: OutboundPhone;
  canSeeBot: (account: string, botId: string) => boolean;
};

export function createOutboundPhoneApplication(deps: OutboundPhoneApplicationDependencies) {
  async function session(principal: Principal) {
    await deps.assertPrincipal(principal);
    if (principal.token) {
      throw new ApplicationFailure(
        'operation_denied',
        'A token cannot configure or control outbound phone calls. Sign in to the app.',
      );
    }
  }

  function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
    const result = schema.safeParse(input);
    if (!result.success)
      throw new ApplicationFailure('invalid_input', 'Send a valid outbound phone request.');
    return result.data;
  }

  function mapError(error: unknown): never {
    if (error instanceof ApplicationFailure) throw error;
    const message = error instanceof Error ? error.message : 'Outbound phone request failed.';
    if (message === 'Outbound call not found.') throw new ApplicationFailure('not_found', message);
    throw new ApplicationFailure('invalid_input', message);
  }

  return {
    outboundPhoneAvailable: () => true,
    async readPhoneSettings(principal: Principal) {
      await session(principal);
      return OutboundPhoneSettings.parse(deps.outboundPhone.settings(principal.account));
    },
    async updatePhoneSettings(principal: Principal, input: unknown) {
      await session(principal);
      const body = parse(OutboundPhoneSettingsUpdate, input);
      try {
        return OutboundPhoneSettings.parse(
          await deps.outboundPhone.updateSettings(principal.account, body),
        );
      } catch (error) {
        mapError(error);
      }
    },
    async setPhoneApiKey(principal: Principal, input: unknown) {
      await session(principal);
      const body = parse(OutboundPhoneKeySet, input);
      try {
        const current = deps.outboundPhone.settings(principal.account);
        return OutboundPhoneSettings.parse(
          await deps.outboundPhone.setApiKey(
            principal.account,
            body.provider ?? current.provider,
            body.apiKey,
          ),
        );
      } catch (error) {
        mapError(error);
      }
    },
    async removePhoneApiKey(principal: Principal, input: unknown) {
      await session(principal);
      const body = parse(OutboundPhoneKeyRemove, input);
      try {
        return OutboundPhoneSettings.parse(
          deps.outboundPhone.removeApiKey(principal.account, body.provider),
        );
      } catch (error) {
        mapError(error);
      }
    },
    async signUpAgentPhone(principal: Principal, input: unknown) {
      await session(principal);
      const body = parse(AgentPhoneSignUpInput, input);
      try {
        return AgentPhoneSignUpReceipt.parse(
          await deps.outboundPhone.startAgentPhoneSignUp(body.email, body.agentName),
        );
      } catch (error) {
        mapError(error);
      }
    },
    async verifyAgentPhone(principal: Principal, input: unknown) {
      await session(principal);
      const body = parse(AgentPhoneVerifyInput, input);
      try {
        return OutboundPhoneSettings.parse(
          await deps.outboundPhone.verifyAgentPhoneSignUp(
            principal.account,
            body.verificationId,
            body.otpCode,
          ),
        );
      } catch (error) {
        mapError(error);
      }
    },
    async listPhoneNumbers(principal: Principal) {
      await session(principal);
      try {
        return OutboundPhoneNumberList.parse({
          numbers: await deps.outboundPhone.listPhoneNumbers(principal.account),
        });
      } catch (error) {
        mapError(error);
      }
    },
    async listOutboundCalls(principal: Principal, query: Record<string, string>) {
      await session(principal);
      const botId = query.botId;
      if (botId !== undefined && !deps.canSeeBot(principal.account, botId))
        throw new ApplicationFailure('not_found', 'Bot not found.');
      const calls = deps.outboundPhone
        .listCalls(principal.account, botId ?? null)
        .filter((call) => deps.canSeeBot(principal.account, call.botId));
      return OutboundCallList.parse({ calls });
    },
    async refreshOutboundCall(principal: Principal, callId: string, input: unknown) {
      await session(principal);
      parse(OutboundCallRefresh, input);
      if (!/^[0-9a-f-]{36}$/i.test(callId))
        throw new ApplicationFailure('not_found', 'Outbound call not found.');
      try {
        return OutboundCallRecord.parse(
          await deps.outboundPhone.refreshCall(principal.account, callId),
        );
      } catch (error) {
        mapError(error);
      }
    },
    async controlOutboundCall(principal: Principal, callId: string, input: unknown) {
      await session(principal);
      const body = parse(OutboundCallControl, input);
      if (!/^[0-9a-f-]{36}$/i.test(callId))
        throw new ApplicationFailure('not_found', 'Outbound call not found.');
      try {
        return OutboundCallControlled.parse(
          await deps.outboundPhone.controlCall(principal.account, callId, body),
        );
      } catch (error) {
        mapError(error);
      }
    },
  };
}

export type OutboundPhoneApplication = ReturnType<typeof createOutboundPhoneApplication>;
