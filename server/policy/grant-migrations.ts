import { randomUUID } from 'node:crypto';
import { WORKSPACE_OWNER } from '../access/index.ts';
import { ALL_BOTS } from '../trust/index.ts';
import type { CapabilityScope } from '../trust/index.ts';
import { capabilityReadScope } from './capability-offers.ts';
import { grantExpiry, GRANT_EXPIRIES } from './grant-expiry.ts';
import { moveCards } from './policy-card-states.ts';
import type {
  StoredCapability,
  CardPayload,
  StoredCard,
  CapabilityOffer,
} from './policy-records.ts';
import type { Policy } from './policy.ts';
import { connectorReadsOn, TOOL_SINKS } from './tool-sinks.ts';

export function retireSecretFillCards(policy: Policy) {
  return moveCards(policy.db, 'cancel', { where: "json_extract(payload,'$.kind')='secret_fill'" });
}

export function retireStandingReadCards(policy: Policy) {
  return moveCards(policy.db, 'cancel', {
    where: "json_extract(payload,'$.kind')='tool' AND json_extract(payload,'$.standing')=1",
  });
}

export function repairConsumedJobCards(policy: Policy) {
  if (
    !policy.db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='execution_jobs'")
      .get()
  )
    return;
  moveCards(policy.db, 'repair_consumed', {
    where: `json_extract(payload,'$.kind')='job'
      AND EXISTS (SELECT 1 FROM policy_outcomes o WHERE o.cardId=policy_cards.id AND json_extract(o.result,'$.decision')='allow')
      AND EXISTS (SELECT 1 FROM execution_jobs j WHERE j.id=json_extract(policy_cards.payload,'$.jobId') AND (j.workerId IS NOT NULL OR j.dispatchedAt>0))`,
  });
}

export function scopeConnectorGrants(policy: Policy) {
  policy.db.exec(
    'CREATE TABLE IF NOT EXISTS trust_migrations (name TEXT PRIMARY KEY, done INTEGER NOT NULL)',
  );
  if (policy.db.prepare("SELECT 1 FROM trust_migrations WHERE name='connector-grant-tools'").get())
    return;
  const exists = (name: string) =>
    !!policy.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
  const parse = (text: string): unknown => {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  };
  const counts = { inferred: 0, assumed: 0, split: 0, cards: 0 };
  const own = !policy.db.isTransaction;
  if (own) policy.db.exec('BEGIN IMMEDIATE');
  try {
    if (exists('capabilities') && exists('capability_usage')) {
      const cardsFor = policy.db.prepare(
        "SELECT c.payload FROM policy_outcomes o JOIN policy_cards c ON c.id=o.cardId WHERE json_extract(o.result,'$.capabilityId')=?",
      );
      const jobUse = policy.db.prepare(
        'SELECT 1 FROM capability_usage WHERE capabilityId=? AND jobId IS NOT NULL LIMIT 1',
      );
      const setScope = policy.db.prepare('UPDATE capabilities SET scope=? WHERE id=?');
      for (const row of policy.db
        .prepare("SELECT * FROM capabilities WHERE sink='net.read' AND revokedAt IS NULL")
        .all() as StoredCapability[]) {
        const scope = parse(row.scope) as CapabilityScope | null;
        if (
          !scope ||
          scope.tools !== undefined ||
          !Array.isArray(scope.hosts) ||
          !scope.methods?.includes?.('GET') ||
          (scope.pathPrefix !== undefined && scope.pathPrefix !== '/')
        )
          continue;
        const coverable = connectorReadsOn(scope.hosts);
        if (!coverable.length) continue;
        const tools = new Set<string>();
        let web = !!jobUse.get(row.id);
        for (const card of (cardsFor.all(row.id) as { payload: string }[])
          .map(({ payload }) => parse(payload) as CardPayload | null)
          .filter(Boolean)) {
          if (card!.kind === 'tool' && coverable.includes(card!.tool!)) tools.add(card!.tool!);
          else web = true;
        }
        if (!tools.size && web) continue;
        let narrowed: string;
        try {
          narrowed = JSON.stringify(
            capabilityReadScope({ ...scope, tools: tools.size ? [...tools] : coverable }),
          );
        } catch {
          continue;
        }
        if (!web) {
          setScope.run(narrowed, row.id);
          counts[tools.size ? 'inferred' : 'assumed']++;
          continue;
        }
        policy.db
          .prepare(`INSERT INTO capabilities(id,account,botId,sink,scope,dataClass,createdAt,expiresAt,revokedAt,createdBy,lastUsedAt)
            VALUES (?,?,?,?,?,?,?,?,NULL,?,?)`)
          .run(
            `cap_${randomUUID()}`,
            row.account,
            row.botId,
            row.sink,
            narrowed,
            row.dataClass,
            row.createdAt,
            row.expiresAt,
            row.createdBy,
            row.lastUsedAt,
          );
        counts.split++;
      }
    }
    const cards = policy.db
      .prepare(`SELECT id,payload FROM policy_cards WHERE status IN ('pending','denied') AND json_extract(payload,'$.kind')='tool'
        AND json_extract(payload,'$.capabilityOffer.sink')='net.read' AND json_extract(payload,'$.capabilityOffer.scope.tools') IS NULL`)
      .all() as Pick<StoredCard, 'id' | 'payload'>[];
    for (const row of cards) {
      const payload = parse(row.payload) as CardPayload & {
        tool: string;
        capabilityOffer: CapabilityOffer;
      };
      if (TOOL_SINKS[payload?.tool]?.ownAccount !== true) continue;
      let offer: CapabilityOffer;
      try {
        offer = {
          ...payload.capabilityOffer,
          scope: capabilityReadScope({ ...payload.capabilityOffer.scope, tools: [payload.tool] }),
        };
      } catch {
        continue;
      }
      const next = { ...payload, capabilityOffer: offer };
      policy.db
        .prepare('UPDATE policy_cards SET payload=? WHERE id=?')
        .run(JSON.stringify(next), row.id);
      counts.cards++;
    }
    if (Object.values(counts).some(Boolean)) {
      policy.db
        .prepare('INSERT INTO policy_audit(revision,event,payload,created) VALUES (?,?,?,?)')
        .run(policy.revision, 'connector_grants_scoped', JSON.stringify(counts), Date.now());
    }
    policy.db
      .prepare("INSERT INTO trust_migrations VALUES ('connector-grant-tools', ?)")
      .run(Date.now());
    if (own) policy.db.exec('COMMIT');
  } catch (error) {
    if (own && policy.db.isTransaction) policy.db.exec('ROLLBACK');
    throw error;
  }
}

export function cutOver(policy: Policy) {
  if (
    (
      policy.db.prepare('SELECT enabled FROM trust_settings WHERE id=1').get() as
        | { enabled: number }
        | undefined
    )?.enabled === 1
  )
    return 0;
  const migrated = policy.store.tx(() => {
    const count = policy.migrateHostRules();
    moveCards(policy.db, 'invalidate');
    policy.db
      .prepare('INSERT INTO policy_audit(revision,event,payload,created) VALUES (?,?,?,?)')
      .run(policy.revision, 'trust_cutover', JSON.stringify({ migrated: count }), Date.now());
    policy.db
      .prepare(
        'INSERT INTO trust_settings(id,enabled,revision) VALUES (1,1,1) ON CONFLICT(id) DO UPDATE SET enabled=1,revision=revision+1',
      )
      .run();
    return count;
  });
  if (migrated)
    policy.store.log(
      null,
      'policy',
      `Trust v2 cutover: ${migrated} host rule${migrated === 1 ? '' : 's'} became ${migrated === 1 ? 'a grant' : 'grants'} in Settings → Safety.`,
    );
  policy.changed();
  return migrated;
}

export function migrateHostRules(policy: Policy) {
  let migrated = 0;
  for (const row of policy.rules()) {
    const rule = row.rule;
    if (
      rule.action !== 'computer_run' ||
      rule.decision !== 'allow' ||
      !Array.isArray(rule.hosts) ||
      !rule.hosts.length
    )
      continue;
    const account = rule.account ?? WORKSPACE_OWNER;
    const target = rule.botId ?? (account === WORKSPACE_OWNER ? ALL_BOTS : null);
    if (target === null) continue;
    try {
      if (target !== ALL_BOTS && policy.owns && !policy.owns(account, policy.store.bot(target).id))
        continue;
      const before = policy.capabilitiesFor(account).filter((row) => row.botId === target).length;
      policy.grantCapability({
        account,
        botId: target,
        sink: 'net.read',
        scope: { hosts: rule.hosts, methods: rule.methods ?? ['GET', 'HEAD'] },
        dataClass: 'private',
        expiresAt: grantExpiry('net.read', 'private', GRANT_EXPIRIES['net.read'].private.default),
        createdBy: account,
      });
      if (policy.capabilitiesFor(account).filter((row) => row.botId === target).length > before)
        migrated++;
    } catch {}
  }
  return migrated;
}
