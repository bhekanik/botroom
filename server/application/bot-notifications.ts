import { BotNotificationsUpdate, BotNotificationsUpdated } from '../../contracts/index.ts';
import type { Principal } from '../access/index.ts';
import { ApplicationFailure } from '../access/index.ts';

export function createBotNotificationsApplication(deps: {
  assertPrincipal: (principal: Principal) => Promise<void>;
  canSeeBot: (account: string, botId: string) => boolean;
  update: (account: string, botId: string, muted: boolean) => unknown;
}) {
  return {
    async updateBotNotifications(principal: Principal, botId: string, input: unknown) {
      await deps.assertPrincipal(principal);
      if (principal.token)
        throw new ApplicationFailure('operation_denied', 'Sign in to change notifications.');
      if (!deps.canSeeBot(principal.account, botId))
        throw new ApplicationFailure('not_found', 'Bot not found.');
      const parsed = BotNotificationsUpdate.safeParse(input);
      if (!parsed.success)
        throw new ApplicationFailure('invalid_input', 'Send {operationId, muted}.');
      return BotNotificationsUpdated.parse(
        deps.update(principal.account, botId, parsed.data.muted),
      );
    },
  };
}
export type BotNotificationsApplication = ReturnType<typeof createBotNotificationsApplication>;
