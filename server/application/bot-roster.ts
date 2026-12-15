import { createHash } from 'node:crypto';
import { BotRosterUpdate, BotRosterUpdated } from '../../contracts/index.ts';
import type { BotRosterPreferences } from '../bots/index.ts';
import type { ApplicationReceipts } from './receipts.ts';
import type { Principal } from '../access/index.ts';
import { ApplicationFailure, OperationIdentityConflict } from '../access/index.ts';
import { sessionOperations } from './session-operations.ts';

export function createBotRosterApplication(deps: {
  assertPrincipal: (principal: Principal) => Promise<void>;
  canSeeBot: (account: string, botId: string) => boolean;
  preferences: BotRosterPreferences;
  receipts: ApplicationReceipts;
  changed: (account: string, botId: string, revision: number) => void;
}) {
  const { write } = sessionOperations(deps.assertPrincipal);
  return {
    updateBotRoster(principal: Principal, botId: string, input: unknown) {
      return write(
        principal,
        'pin a bot',
        '{operationId, pinned, expectedRevision}',
        BotRosterUpdate,
        input,
        BotRosterUpdated,
        (change) => {
          if (!deps.canSeeBot(principal.account, botId))
            throw new ApplicationFailure('not_found', 'Bot not found.');
          const payloadHash = createHash('sha256')
            .update(JSON.stringify([botId, change.pinned, change.expectedRevision]))
            .digest('hex');
          let changed = false;
          const result = deps.receipts.transaction(() => {
            let claim;
            try {
              claim = deps.receipts.claim({
                account: principal.account,
                operationId: change.operationId,
                operation: 'bot.roster.update',
                targetId: botId,
                payloadHash,
              });
            } catch (error) {
              if (error instanceof OperationIdentityConflict)
                throw new ApplicationFailure('idempotency_conflict', error.message);
              throw error;
            }
            if (!claim.created) return BotRosterUpdated.parse(JSON.parse(claim.receipt.result));
            const before = deps.preferences.read(principal.account, botId);
            const saved = BotRosterUpdated.parse({
              botId,
              ...deps.preferences.update(
                principal.account,
                botId,
                change.pinned,
                change.expectedRevision,
              ),
            });
            deps.receipts.complete(principal.account, change.operationId, 'succeeded', saved);
            changed = saved.revision !== before.revision;
            return saved;
          });
          if (changed) deps.changed(principal.account, botId, result.revision);
          return result;
        },
      );
    },
  };
}
export type BotRosterApplication = ReturnType<typeof createBotRosterApplication>;
