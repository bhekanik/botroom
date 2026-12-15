import type { GoalLive, GoalTerms } from './goal-cards.ts';
import { decideComputerRun, decideNativeAction, nativeCrossing } from '../computers/index.ts';
import { WORKSPACE_OWNER } from '../access/index.ts';
import { reviewJobSecrets } from '../computers/index.ts';
import { GivenAddresses } from '../trust/index.ts';
import type { DatabaseSync } from 'node:sqlite';
import type { Store } from '../store/index.ts';
import type { ComputerRunDecision, NativePayload } from '../computers/index.ts';
import type {
  CardOutcome,
  CardPayload,
  ComputerLevels,
  CrossingSubject,
  Effect,
  PolicyJob,
  RuleRow,
  UncheckedFields,
} from './policy-records.ts';
import type { Crossing } from './tool-sinks.ts';
import type { PreferenceChangeInput } from '../identity/index.ts';
import type { AccessCardPayload } from './governance.ts';

import { commandRules, decodeRule } from './rule-validation.ts';
import type { StoredRuleRow } from './rule-validation.ts';
import { APPROVAL_WINDOW_MS } from './card-limits.ts';
import * as toolDecisions from './tool-decisions.ts';
import * as connectionWrites from './connection-writes.ts';
import * as taskPlans from './task-plans.ts';
import * as egressGrants from './egress-grants.ts';
import * as capabilities from './capabilities.ts';
import * as migrations from './grant-migrations.ts';
import * as cardLifecycle from './card-lifecycle.ts';
import * as cardDecisions from './card-decisions.ts';
import * as jobAuthorization from './job-authorization.ts';
import * as ruleSettings from './rule-settings.ts';
import { createGrantTables } from './grant-tables.ts';

export { ARGUMENT_EFFECT_TOOLS, EFFECTS, canonicalPath, jobEffect, toolEffect } from './effects.ts';
export { policyForAudience } from './policy-audience.ts';
export { validateRule } from './rule-validation.ts';
export { GRANT_EXPIRIES, grantExpiry } from './grant-expiry.ts';
export { APPROVAL_WINDOW_MS, CARD_PAYLOAD_BYTES, MAX_PENDING_CARDS } from './card-limits.ts';
export { PAGE_CHANGED_REASON } from './tool-decisions.ts';
export { EGRESS_REFUSED_REASON } from './egress-grants.ts';

type SecretsVault = Parameters<typeof reviewJobSecrets>[0];
type CommandReview = Omit<ComputerRunDecision, 'ruleId'> & { ruleId?: string | null };
export type CommandDecision = CommandReview & { revision: number };
export type PolicyOptions = { changed?: () => void; approvalWindowMs?: number; now?: () => number };
export type PublicBriefCheck = {
  id: string;
  chatId: string;
  rootRunId: string;
  botId: string;
  account: string;
  brief: string;
};
export type GoalApproval = {
  goal: GoalTerms & { endsAt: number };
  rootRunId: string;
  botId: string;
  account: string;
  cardId: string;
};
export type ReviewReceipt = {
  id: string;
  fingerprint: string;
  revision: number;
  reviewedAt: number;
};

type Rest<Job> = Job extends (policy: Policy, ...rest: infer Parameters) => unknown
  ? Parameters
  : never;

export class Policy {
  declare store: Store;
  declare db: DatabaseSync;
  declare changed: () => void;
  declare approvalWindowMs: number;
  declare now: () => number;
  declare given: GivenAddresses;
  declare tokenOf: (rootRunId: string) => string | null;
  declare idleTasks: Set<string>;
  declare computers: ComputerLevels | null;
  declare secrets: SecretsVault | null;
  declare homeHost: ((account: string) => string | null | undefined) | null;
  declare connectedReadTool: ((account: string, host: string) => string | null | undefined) | null;
  declare ownAddresses: ((account: string) => string[]) | null;
  declare owns?: (account: string, botId: string | undefined) => boolean;
  declare reviewedPublicBrief?: (check: PublicBriefCheck) => unknown;
  declare applyPreference?: (change: PreferenceChangeInput) => CardOutcome;
  declare applyKnowledge?: (payload: CardPayload, receipt: ReviewReceipt) => CardOutcome;
  declare applyAccess?: (payload: AccessCardPayload, revision: number) => CardOutcome;
  declare applyGoal?: (approved: GoalApproval) => void;
  declare goalLive?: (rootRunId: string) => boolean;
  declare goalState?: (workItemId: string) => GoalLive | null;
  declare delegatedAuthority?: (
    subject: CrossingSubject,
    rootRunId: unknown,
  ) => { grants: string[] } | null;
  declare delegatedOpen?: (rootRunId: string) => boolean;
  constructor(
    store: Store,
    {
      changed = () => {},
      approvalWindowMs = APPROVAL_WINDOW_MS,
      now = Date.now,
    }: PolicyOptions = {},
  ) {
    this.store = store;
    this.db = store.db;
    this.changed = changed;
    createGrantTables(this.db);
    this.approvalWindowMs = approvalWindowMs;
    this.now = now;
    this.given = new GivenAddresses(this.db, { now: () => this.now() });
    this.tokenOf = () => null;
    this.given.sweep();
    this.idleTasks = new Set();
    this.db
      .exec(`CREATE TABLE IF NOT EXISTS policy_state (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL);
      INSERT OR IGNORE INTO policy_state VALUES (1,0);
      CREATE TABLE IF NOT EXISTS policy_rules (id TEXT PRIMARY KEY, rule TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS policy_audit (id INTEGER PRIMARY KEY, revision INTEGER NOT NULL, event TEXT NOT NULL, payload TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS policy_cards (id TEXT PRIMARY KEY, chatId TEXT NOT NULL, requestKey TEXT UNIQUE NOT NULL, fingerprint TEXT NOT NULL,
        revision INTEGER NOT NULL, payload TEXT NOT NULL, status TEXT NOT NULL, deadline INTEGER NOT NULL, created INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS policy_cards_status ON policy_cards(status);
      CREATE INDEX IF NOT EXISTS policy_cards_created ON policy_cards(created);
      CREATE INDEX IF NOT EXISTS policy_cards_chat_created ON policy_cards(chatId, created);
      CREATE TABLE IF NOT EXISTS policy_outcomes (cardId TEXT PRIMARY KEY,result TEXT NOT NULL);
      -- When a card stopped waiting on the person, by any path (decided, expired, invalidated): a side table and a trigger,
      -- because earlier releases insert into policy_cards positionally. quiet-replies.ts reads it (D-UI-321).
      CREATE TABLE IF NOT EXISTS policy_card_settled (cardId TEXT PRIMARY KEY, settled INTEGER NOT NULL);
      CREATE TRIGGER IF NOT EXISTS policy_cards_settled AFTER UPDATE OF status ON policy_cards WHEN OLD.status='pending' AND NEW.status<>'pending'
        BEGIN INSERT OR IGNORE INTO policy_card_settled VALUES (NEW.id, CAST(unixepoch('subsec')*1000 AS INTEGER)); END;`);
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS policy_settings (id INTEGER PRIMARY KEY CHECK(id=1), autoReview INTEGER NOT NULL)',
    );
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS policy_card_dwell (cardId TEXT PRIMARY KEY, dwellMs INTEGER NOT NULL)',
    );
    this.repairConsumedJobCards();
    this.scopeConnectorGrants();
    this.retireSecretFillCards();
    this.retireStandingReadCards();
    this.computers = null;
    this.secrets = null;
    this.homeHost = null;
    this.connectedReadTool = null;
    this.ownAddresses = null;
  }
  retireSecretFillCards(...args: Rest<typeof migrations.retireSecretFillCards>) {
    return migrations.retireSecretFillCards(this, ...args);
  }
  retireStandingReadCards(...args: Rest<typeof migrations.retireStandingReadCards>) {
    return migrations.retireStandingReadCards(this, ...args);
  }
  toolContext(...args: Rest<typeof toolDecisions.toolContext>) {
    return toolDecisions.toolContext(this, ...args);
  }
  repairConsumedJobCards(...args: Rest<typeof migrations.repairConsumedJobCards>) {
    return migrations.repairConsumedJobCards(this, ...args);
  }
  scopeConnectorGrants(...args: Rest<typeof migrations.scopeConnectorGrants>) {
    return migrations.scopeConnectorGrants(this, ...args);
  }
  consumeJobCard(...args: Rest<typeof cardLifecycle.consumeJobCard>) {
    return cardLifecycle.consumeJobCard(this, ...args);
  }
  get autoReview() {
    return (
      ((
        this.db.prepare('SELECT autoReview FROM policy_settings WHERE id=1').get() as
          | { autoReview: number }
          | undefined
      )?.autoReview ?? 1) === 1
    );
  }
  cutOver(...args: Rest<typeof migrations.cutOver>) {
    return migrations.cutOver(this, ...args);
  }
  setAutoReview(...args: Rest<typeof ruleSettings.setAutoReview>) {
    return ruleSettings.setAutoReview(this, ...args);
  }
  decideNativeAction(
    payload: NativePayload,
    principals: string[],
    level: string,
    {
      botId = principals.at(-1) as string,
      job = null,
      checkOnly = false,
    }: { botId?: string; job?: PolicyJob | null; checkOnly?: boolean } = {},
  ) {
    const relevant = this.rules().filter((r) => !r.rule.botId || principals.includes(r.rule.botId));
    let effect = decideNativeAction(payload, {
      level,
      autoReview: this.autoReview,
      rules: commandRules(relevant, botId),
    }) as CommandReview;
    const restriction = relevant.find(
      (r) => r.rule.action.startsWith('file_') && r.rule.decision !== 'allow',
    );
    if (restriction && effect.decision === 'allow')
      effect = {
        ...effect,
        decision: 'ask',
        ruleId: restriction.id,
        reason:
          'A folder rule exists that a native agent can’t be held to, so each action needs your review.',
        flagged: ['A folder rule a native agent can’t be held to'],
      };
    const owner = job ?? { botId, requester: WORKSPACE_OWNER };
    const crossing: Crossing = nativeCrossing(payload);
    const trust = this.decideCrossing(owner, crossing, principals, level, effect);
    const words =
      trust.step === 7
        ? { reason: effect.reason, flagged: effect.flagged ?? [] }
        : { reason: trust.reason, flagged: trust.flagged };
    if (trust.decision === 'allow' && trust.capabilityId && checkOnly) {
      this.db
        .prepare(`INSERT INTO egress_audit(createdAt,jobId,workerId,botId,chatId,host,method,bytes,decision,capabilityId,reason)
        VALUES (?,?,?,?,?,?,?,NULL,'checked',?,?)`)
        .run(
          Date.now(),
          job?.id ?? null,
          job?.workerId ?? null,
          botId,
          job?.chatId ?? null,
          crossing.host ?? crossing.hosts?.[0] ?? null,
          crossing.method ?? crossing.methods?.[0] ?? null,
          trust.capabilityId,
          trust.reason,
        );
    }
    if (trust.decision === 'allow' && trust.capabilityId && !checkOnly) {
      const refused = this.recordCrossing(owner, crossing, trust);
      if (refused)
        return {
          ...effect,
          decision: 'deny',
          checkError: 'native_check_failed',
          ruleId: null,
          reason: refused,
          flagged: [],
        };
    }
    return {
      ...effect,
      decision: trust.decision,
      ruleId: trust.ruleId,
      ...words,
      ...(trust.capabilityId && trust.decision === 'allow'
        ? { capabilityId: trust.capabilityId }
        : {}),
    };
  }
  decideCrossing(...args: Rest<typeof toolDecisions.decideCrossing>) {
    return toolDecisions.decideCrossing(this, ...args);
  }
  recordCrossing(...args: Rest<typeof toolDecisions.recordCrossing>) {
    return toolDecisions.recordCrossing(this, ...args);
  }
  decideToolCall(...args: Rest<typeof toolDecisions.decideToolCall>) {
    return toolDecisions.decideToolCall(this, ...args);
  }
  decideConnectionWrite(...args: Rest<typeof connectionWrites.decideConnectionWrite>) {
    return connectionWrites.decideConnectionWrite(this, ...args);
  }
  noteToolOutcome(...args: Rest<typeof connectionWrites.noteToolOutcome>) {
    return connectionWrites.noteToolOutcome(this, ...args);
  }
  proposeTaskCard(...args: Rest<typeof taskPlans.proposeTaskCard>) {
    return taskPlans.proposeTaskCard(this, ...args);
  }
  applyTaskCard(...args: Rest<typeof taskPlans.applyTaskCard>) {
    return taskPlans.applyTaskCard(this, ...args);
  }
  endIdleTasks(...args: Rest<typeof taskPlans.endIdleTasks>) {
    return taskPlans.endIdleTasks(this, ...args);
  }
  endTask(...args: Rest<typeof taskPlans.endTask>) {
    return taskPlans.endTask(this, ...args);
  }
  openDoor(...args: Rest<typeof egressGrants.openDoor>) {
    return egressGrants.openDoor(this, ...args);
  }
  egressGrantCard(...args: Rest<typeof egressGrants.egressGrantCard>) {
    return egressGrants.egressGrantCard(this, ...args);
  }
  decideToolHop(...args: Rest<typeof toolDecisions.decideToolHop>) {
    return toolDecisions.decideToolHop(this, ...args);
  }
  voidStalePageCards(...args: Rest<typeof cardLifecycle.voidStalePageCards>) {
    return cardLifecycle.voidStalePageCards(this, ...args);
  }
  voidToolCard(...args: Rest<typeof cardLifecycle.voidToolCard>) {
    return cardLifecycle.voidToolCard(this, ...args);
  }
  spendToolCard(...args: Rest<typeof cardLifecycle.spendToolCard>) {
    return cardLifecycle.spendToolCard(this, ...args);
  }
  liveToolOffer(...args: Rest<typeof capabilities.liveToolOffer>) {
    return capabilities.liveToolOffer(this, ...args);
  }
  capability(...args: Rest<typeof capabilities.capability>) {
    return capabilities.capability(this, ...args);
  }
  decideComputerRun(
    effect: Pick<Effect, 'command' | 'cwd'>,
    principals: string[],
    level: string,
    { botId = principals.at(-1) }: { botId?: string } = {},
  ): CommandDecision {
    const relevant = this.rules().filter((r) => !r.rule.botId || principals.includes(r.rule.botId));
    const result = decideComputerRun({
      command: effect.command,
      cwd: effect.cwd ?? null,
      level,
      autoReview: this.autoReview,
      rules: commandRules(relevant, botId),
    }) as CommandReview;
    const restriction = relevant.find(
      (r) => r.rule.action.startsWith('file_') && r.rule.decision !== 'allow',
    );
    if (restriction && result.decision === 'allow')
      return {
        ...result,
        decision: 'ask',
        ruleId: restriction.id,
        reason:
          'A folder rule exists that a shell can’t enforce, so each command needs your review.',
        flagged: ['A folder rule a shell can’t enforce'],
        revision: this.revision,
      };
    return { ...result, revision: this.revision };
  }
  get revision(): number {
    const read = () =>
      (
        this.db.prepare('SELECT revision FROM policy_state WHERE id=1').get() as {
          revision: number;
        }
      ).revision;
    return this.store.reads?.memo('policy_revision', read) ?? read();
  }
  rules(): RuleRow[] {
    const bots = this.store.bots();
    const read = () =>
      this.db.prepare('SELECT * FROM policy_rules ORDER BY created,id').all() as StoredRuleRow[];
    return (this.store.reads?.memo('policy_rules', read) ?? read()).map(decodeRule).map((row) => {
      if (row.rule.action === 'delegate' && row.rule.resource) {
        const target = bots.find(
          (bot) =>
            bot.id === row.rule.resource ||
            bot.name.toLowerCase() === row.rule.resource!.toLowerCase(),
        );
        if (target) row.rule.resource = target.id;
      }
      return row;
    });
  }
  capabilitiesFor(...args: Rest<typeof capabilities.capabilitiesFor>) {
    return capabilities.capabilitiesFor(this, ...args);
  }
  egressCapabilitiesFor(...args: Rest<typeof egressGrants.egressCapabilitiesFor>) {
    return egressGrants.egressCapabilitiesFor(this, ...args);
  }
  grantCapability(...args: Rest<typeof capabilities.grantCapability>) {
    return capabilities.grantCapability(this, ...args);
  }
  revokeCapability(...args: Rest<typeof capabilities.revokeCapability>) {
    return capabilities.revokeCapability(this, ...args);
  }
  recordCapabilityUse(...args: Rest<typeof capabilities.recordCapabilityUse>) {
    return capabilities.recordCapabilityUse(this, ...args);
  }
  recordBlockedEgress(...args: Rest<typeof egressGrants.recordBlockedEgress>) {
    return egressGrants.recordBlockedEgress(this, ...args);
  }
  recordCrossings(...args: Rest<typeof egressGrants.recordCrossings>) {
    return egressGrants.recordCrossings(this, ...args);
  }
  migrateHostRules(...args: Rest<typeof migrations.migrateHostRules>) {
    return migrations.migrateHostRules(this, ...args);
  }
  egressAudit(...args: Rest<typeof egressGrants.egressAudit>) {
    return egressGrants.egressAudit(this, ...args);
  }
  snapshot(...args: Rest<typeof ruleSettings.snapshot>) {
    return ruleSettings.snapshot(this, ...args);
  }
  validate(...args: Rest<typeof ruleSettings.validate>) {
    return ruleSettings.validate(this, ...args);
  }
  mutate(...args: Rest<typeof ruleSettings.mutate>) {
    return ruleSettings.mutate(this, ...args);
  }
  save(...args: Rest<typeof ruleSettings.save>) {
    return ruleSettings.save(this, ...args);
  }
  revoke(...args: Rest<typeof ruleSettings.revoke>) {
    return ruleSettings.revoke(this, ...args);
  }
  revokeBotRules(...args: Rest<typeof ruleSettings.revokeBotRules>) {
    return ruleSettings.revokeBotRules(this, ...args);
  }
  conversationalRevoke(...args: Rest<typeof ruleSettings.conversationalRevoke>) {
    return ruleSettings.conversationalRevoke(this, ...args);
  }
  decide(
    effect: Effect | UncheckedFields | undefined,
    principals: unknown,
  ): ReturnType<typeof ruleSettings.decide>;
  decide(...args: Rest<typeof ruleSettings.decide>) {
    return ruleSettings.decide(this, ...args);
  }
  cards(...args: Rest<typeof cardLifecycle.cards>) {
    return cardLifecycle.cards(this, ...args);
  }
  expireCards(...args: Rest<typeof cardLifecycle.expireCards>) {
    return cardLifecycle.expireCards(this, ...args);
  }
  withTaskState(...args: Rest<typeof cardLifecycle.withTaskState>) {
    return cardLifecycle.withTaskState(this, ...args);
  }
  card(...args: Rest<typeof cardLifecycle.card>) {
    return cardLifecycle.card(this, ...args);
  }
  request(...args: Rest<typeof cardLifecycle.request>) {
    return cardLifecycle.request(this, ...args);
  }
  decideCard(...args: Rest<typeof cardDecisions.decideCard>) {
    return cardDecisions.decideCard(this, ...args);
  }
  settleCard(...args: Rest<typeof cardLifecycle.settleCard>) {
    return cardLifecycle.settleCard(this, ...args);
  }
  recordDwell(...args: Rest<typeof cardLifecycle.recordDwell>) {
    return cardLifecycle.recordDwell(this, ...args);
  }
  outcome(...args: Rest<typeof cardLifecycle.outcome>) {
    return cardLifecycle.outcome(this, ...args);
  }
  answerNarrowing(...args: Rest<typeof cardDecisions.answerNarrowing>) {
    return cardDecisions.answerNarrowing(this, ...args);
  }
  authorizeJob(...args: Rest<typeof jobAuthorization.authorizeJob>) {
    return jobAuthorization.authorizeJob(this, ...args);
  }
  approvalDeadline(...args: Rest<typeof jobAuthorization.approvalDeadline>) {
    return jobAuthorization.approvalDeadline(this, ...args);
  }
  cardLabels(...args: Rest<typeof cardLifecycle.cardLabels>) {
    return cardLifecycle.cardLabels(this, ...args);
  }
  cardRefused(...args: Rest<typeof cardLifecycle.cardRefused>) {
    return cardLifecycle.cardRefused(this, ...args);
  }
  authorizePage(...args: Rest<typeof jobAuthorization.authorizePage>) {
    return jobAuthorization.authorizePage(this, ...args);
  }
  authorizeShell(...args: Rest<typeof jobAuthorization.authorizeShell>) {
    return jobAuthorization.authorizeShell(this, ...args);
  }
  cardComputer(...args: Rest<typeof jobAuthorization.cardComputer>) {
    return jobAuthorization.cardComputer(this, ...args);
  }
  recordBlocked(...args: Rest<typeof jobAuthorization.recordBlocked>) {
    return jobAuthorization.recordBlocked(this, ...args);
  }
  liveOffer(...args: Rest<typeof capabilities.liveOffer>) {
    return capabilities.liveOffer(this, ...args);
  }
  invalidateComputer(...args: Rest<typeof cardLifecycle.invalidateComputer>) {
    return cardLifecycle.invalidateComputer(this, ...args);
  }
  awaitsPersonOnComputer(...args: Rest<typeof cardLifecycle.awaitsPersonOnComputer>) {
    return cardLifecycle.awaitsPersonOnComputer(this, ...args);
  }
  jobReview(...args: Rest<typeof cardLifecycle.jobReview>) {
    return cardLifecycle.jobReview(this, ...args);
  }
  cancelJob(...args: Rest<typeof cardLifecycle.cancelJob>) {
    return cardLifecycle.cancelJob(this, ...args);
  }
  cancelChat(...args: Rest<typeof cardLifecycle.cancelChat>) {
    return cardLifecycle.cancelChat(this, ...args);
  }
  carry(...args: Rest<typeof cardLifecycle.carry>) {
    return cardLifecycle.carry(this, ...args);
  }
}
