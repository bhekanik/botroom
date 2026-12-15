import { WORKSPACE_OWNER } from '../access/index.ts';
import type { PolicyRule, PolicySnapshot } from './policy-records.ts';

type RuleAuditPayload = { before?: PolicyRule | null; after?: PolicyRule | null; account?: string };
export function policyForAudience<View extends PolicySnapshot>(
  snapshot: View,
  everyone: (test: (account: string) => boolean) => boolean,
  canSeeBot: (botId: string) => boolean = () => true,
) {
  const visible = (rule: Pick<PolicyRule, 'hosts' | 'account'> | null | undefined) =>
    !rule?.hosts || everyone((account) => rule.account === account);
  return {
    ...snapshot,
    rules: Array.isArray(snapshot.rules)
      ? snapshot.rules.filter(
          (row) =>
            visible(row.rule) && (typeof row.rule?.botId !== 'string' || canSeeBot(row.rule.botId)),
        )
      : snapshot.rules,
    audit:
      everyone((account) => account === WORKSPACE_OWNER) && Array.isArray(snapshot.audit)
        ? snapshot.audit.filter((row) => {
            let payload: RuleAuditPayload;
            try {
              payload = JSON.parse(row.payload);
            } catch {
              return false;
            }
            return (
              visible(payload?.before) &&
              visible(payload?.after) &&
              (payload?.account === undefined || everyone((account) => account === payload.account))
            );
          })
        : [],
  };
}
