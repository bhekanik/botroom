import { randomUUID } from 'node:crypto';
import { EFFECTS, canonicalPath } from './effects.ts';
import { moveCards } from './policy-card-states.ts';
import type {
  PolicySnapshot,
  PolicyAuditRow,
  PolicyRule,
  Effect,
  EffectDecision,
} from './policy-records.ts';
import type { Policy, CommandDecision } from './policy.ts';
import { validateRule, validateEffect, matches } from './rule-validation.ts';

export function setAutoReview(
  policy: Policy,
  { enabled, expectedRevision }: { enabled: unknown; expectedRevision: unknown },
) {
  if (typeof enabled !== 'boolean') throw new Error('Choose on or off for auto-review.');
  policy.db.exec('BEGIN IMMEDIATE');
  try {
    policy.mutate(
      'auto_review_changed',
      { before: policy.autoReview, after: enabled },
      expectedRevision,
    );
    policy.db
      .prepare(
        'INSERT INTO policy_settings VALUES (1,?) ON CONFLICT(id) DO UPDATE SET autoReview=excluded.autoReview',
      )
      .run(enabled ? 1 : 0);
    policy.db.exec('COMMIT');
  } catch (error) {
    if (policy.db.isTransaction) policy.db.exec('ROLLBACK');
    throw error;
  }
  policy.changed();
  return policy.snapshot();
}

export function snapshot(policy: Policy, botId?: string): PolicySnapshot {
  return {
    revision: policy.revision,
    autoReview: policy.autoReview,
    catalog: EFFECTS,
    rules: policy.rules().filter((r) => !botId || !r.rule.botId || r.rule.botId === botId),
    audit: policy.db
      .prepare('SELECT * FROM policy_audit ORDER BY id DESC LIMIT 60')
      .all() as PolicyAuditRow[],
  };
}

export function validate(policy: Policy, input: unknown): PolicyRule {
  const rule = validateRule(input);
  if (rule.botId) rule.botId = policy.store.bot(rule.botId).id;
  if (rule.action === 'delegate' && rule.resource)
    rule.resource = policy.store.bot(rule.resource).id;
  return rule;
}

function affectedBotIds(event: string, payload: unknown): Set<string> | null {
  if (event !== 'rule_saved' && event !== 'rule_revoked') return null;
  if (!payload || typeof payload !== 'object') return null;
  const { before, after } = payload as { before?: PolicyRule | null; after?: PolicyRule | null };
  const touched = [before, after].filter((rule): rule is PolicyRule => Boolean(rule));
  if (!touched.length) return null;
  if (touched.some((rule) => !rule.botId)) return null;
  const bots = new Set<string>();
  for (const rule of touched) {
    if (rule.botId) bots.add(rule.botId);
    if (rule.action === 'delegate' && rule.resource) bots.add(rule.resource);
  }
  return bots.size ? bots : null;
}

function cardTouchesBots(
  policy: Policy,
  row: { chatId: string; payload: string },
  bots: Set<string>,
): boolean {
  try {
    const chat = policy.store.chat(row.chatId);
    if (bots.has(chat.botId) || chat.lineage.some((id) => bots.has(id))) return true;
  } catch {
    return true;
  }
  try {
    const parsed = JSON.parse(row.payload) as {
      botId?: unknown;
      principals?: unknown;
      effect?: { resource?: unknown };
    };
    if (typeof parsed.botId === 'string' && bots.has(parsed.botId)) return true;
    if (Array.isArray(parsed.principals) && parsed.principals.some((id) => bots.has(String(id))))
      return true;
    if (typeof parsed.effect?.resource === 'string' && bots.has(parsed.effect.resource))
      return true;
  } catch {
    return true;
  }
  return false;
}

export function mutate(policy: Policy, event: string, payload: unknown, expectedRevision: unknown) {
  if (expectedRevision !== policy.revision)
    throw new Error('Policy revision changed. Refresh before editing.');
  policy.db.prepare('UPDATE policy_state SET revision=revision+1 WHERE id=1').run();
  policy.db
    .prepare('INSERT INTO policy_audit(revision,event,payload,created) VALUES (?,?,?,?)')
    .run(policy.revision, event, JSON.stringify(payload), Date.now());
  const affected = affectedBotIds(event, payload);
  if (!affected) {
    moveCards(policy.db, 'invalidate');
    return;
  }
  const open = policy.db
    .prepare("SELECT id, chatId, payload FROM policy_cards WHERE status IN ('pending','approved')")
    .all() as Array<{ id: string; chatId: string; payload: string }>;
  for (const card of open) {
    if (cardTouchesBots(policy, card, affected)) {
      moveCards(policy.db, 'invalidate', { where: 'id=?', args: [card.id] });
    } else {
      policy.db
        .prepare(
          "UPDATE policy_cards SET revision=? WHERE id=? AND status IN ('pending','approved')",
        )
        .run(policy.revision, card.id);
    }
  }
}

export function save(
  policy: Policy,
  {
    rule: input,
    id,
    expectedRevision,
  }: { rule: unknown; id?: string | null; expectedRevision: unknown },
  notify = true,
) {
  const rule = policy.validate(input);
  const before = id ? policy.rules().find((r) => r.id === id) : null;
  if (id && !before) throw new Error('Rule not found.');
  const own = !policy.db.isTransaction;
  if (own) policy.db.exec('BEGIN IMMEDIATE');
  try {
    const ruleId = id || randomUUID();
    policy.mutate(
      'rule_saved',
      { id: ruleId, before: before?.rule || null, after: rule },
      expectedRevision,
    );
    policy.db
      .prepare(
        'INSERT INTO policy_rules VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET rule=excluded.rule',
      )
      .run(ruleId, JSON.stringify(rule), Date.now());
    if (own) policy.db.exec('COMMIT');
    if (notify) policy.changed();
    return { ...policy.snapshot(rule.botId), savedRuleId: ruleId };
  } catch (error) {
    if (own && policy.db.isTransaction) policy.db.exec('ROLLBACK');
    throw error;
  }
}

export function revoke(
  policy: Policy,
  { id, expectedRevision }: { id: string; expectedRevision: unknown },
  actor = 'human',
) {
  const before = policy.rules().find((r) => r.id === id);
  if (!before) throw new Error('Rule not found.');
  if (actor !== 'human' && before.rule.decision !== 'allow')
    throw new Error('Removing a restriction requires human review.');
  policy.db.exec('BEGIN IMMEDIATE');
  try {
    const after = actor === 'human' ? null : { ...before.rule, decision: 'deny' };
    policy.mutate('rule_revoked', { id, before: before.rule, after, actor }, expectedRevision);
    if (after)
      policy.db.prepare('UPDATE policy_rules SET rule=? WHERE id=?').run(JSON.stringify(after), id);
    else policy.db.prepare('DELETE FROM policy_rules WHERE id=?').run(id);
    policy.db.exec('COMMIT');
  } catch (error) {
    policy.db.exec('ROLLBACK');
    throw error;
  }
  policy.changed();
  return policy.snapshot();
}

export function revokeBotRules(policy: Policy, botId: string) {
  for (const row of policy.rules())
    if (row.rule.botId === botId || row.rule.resource === botId)
      revoke(policy, { id: row.id, expectedRevision: policy.revision }, 'human');
}

export function conversationalRevoke(
  policy: Policy,
  content: unknown,
  chatId: string,
  run?: { id: string; deadline: number } | null,
) {
  if (typeof content !== 'string' || content.length > 2000 || /[\r\n]/.test(content)) return null;
  const text = content.trim().replace(/[.!]$/, '');
  const natural =
    /^(?:please )?(?:stop allowing this bot to|do not allow this bot to|don't allow this bot to|revoke this bot's permission to) (edit|write|read|list) (?:the )?folder ([A-Za-z0-9_./-]+) in workspace ([A-Za-z0-9_.:-]+)$/i.exec(
      text,
    );
  if (natural && !policy.store.chat(chatId).lineage.length) {
    const chat = policy.store.chat(chatId);
    const action = natural[1]!.toLowerCase() === 'edit' ? 'write' : natural[1]!.toLowerCase();
    return policy.save({
      rule: {
        scope: 'bot',
        botId: chat.botId,
        action: `file_${action}`,
        decision: 'deny',
        workspaceId: natural[3],
        pathPrefix: natural[2],
      },
      expectedRevision: policy.revision,
    });
  }
  const incomplete =
    /^(?:please )?(?:stop allowing this bot to|do not allow this bot to|don't allow this bot to|revoke this bot's permission to) (?:edit|write|read|list) (?:(?:that|the|this) folder|folder ([A-Za-z0-9_./-]+))$/i.exec(
      text,
    );
  if (incomplete && !policy.store.chat(chatId).lineage.length) {
    const verb = /\b(edit|write|read|list)\b/i.exec(text)![1]!.toLowerCase();
    const payload = {
      kind: 'narrowing',
      action: verb === 'edit' ? 'write' : verb,
      ...(incomplete[1] ? { path: canonicalPath(incomplete[1]) } : {}),
      question:
        'Which exact configured workspace and relative folder should this bot stop accessing? This answer only adds Deny; it cannot grant access.',
    };
    return run
      ? policy.request({ chatId, requestKey: `narrow-${run.id}`, payload, deadline: run.deadline })
      : { status: 'needs_input', ...payload };
  }
  const narrowing =
    typeof content === 'string' &&
    /^deny (read|write|list) in workspace ([A-Za-z0-9_.:-]{1,160}) at path ([^\r\n]+)$/i.exec(
      content.trim(),
    );
  if (narrowing && !policy.store.chat(chatId).lineage.length) {
    const chat = policy.store.chat(chatId);
    return policy.save({
      rule: {
        scope: 'bot',
        botId: chat.botId,
        action: `file_${narrowing[1]!.toLowerCase()}`,
        decision: 'deny',
        workspaceId: narrowing[2],
        pathPrefix: narrowing[3],
      },
      expectedRevision: policy.revision,
    });
  }
  const id =
    typeof content === 'string' &&
    /^revoke permission ([a-f0-9-]{36})[.!]?$/i.exec(content.trim())?.[1];
  if (!id) return null;
  const chat = policy.store.chat(chatId);
  const row = policy.rules().find((r) => r.id === id);
  if (!row || chat.lineage.length || row.rule.botId !== chat.botId || row.rule.decision !== 'allow')
    return null;
  return policy.revoke({ id, expectedRevision: policy.revision }, 'authenticated_exact_request');
}

export function decide(
  policy: Policy,
  effect: Effect | undefined,
  principals: unknown,
): EffectDecision | CommandDecision {
  try {
    effect = validateEffect(effect);
    if (effect.action === 'delegate')
      effect.resource = policy.store.bot(effect.resource as string).id;
  } catch (error) {
    return {
      decision: 'deny',
      reason: `Invalid effect: ${(error as Error).message}`,
      revision: policy.revision,
    };
  }
  if (
    !Array.isArray(principals) ||
    !principals.length ||
    principals.some((id) => typeof id !== 'string' || !id)
  )
    return { decision: 'deny', reason: 'Missing principals.', revision: policy.revision };
  if (effect.action === 'computer_run') return policy.decideComputerRun(effect, principals, 'full');
  const rules = policy.rules();
  const relevant = rules.filter((r) => !r.rule.botId || principals.includes(r.rule.botId));
  if (['command', 'native', 'shell'].includes(effect.action)) {
    const restriction = relevant.find(
      (r) => r.rule.action.startsWith('file_') && r.rule.decision !== 'allow',
    );
    if (restriction)
      return {
        decision: 'deny',
        ruleId: restriction.id,
        reason:
          'Opaque host operation cannot enforce file restrictions. Use a typed workspace_file operation instead.',
        revision: policy.revision,
      };
  }
  const found = relevant.filter((r) => matches(r.rule, effect));
  const deny = found.find((r) => r.rule.decision === 'deny');
  if (deny)
    return {
      decision: 'deny',
      ruleId: deny.id,
      reason: 'Explicit Deny wins across global, bot and delegation rules.',
      revision: policy.revision,
    };
  const globalAsk = found.find((r) => r.rule.scope === 'global' && r.rule.decision === 'ask');
  if (globalAsk)
    return {
      decision: 'ask',
      ruleId: globalAsk.id,
      reason: 'Explicit global Ask cannot be widened locally.',
      revision: policy.revision,
    };
  for (const botId of principals) {
    const local = found.filter((r) => !r.rule.botId || r.rule.botId === botId);
    const ask = local.find((r) => r.rule.decision === 'ask');
    if (ask)
      return {
        decision: 'ask',
        ruleId: ask.id,
        reason: 'A lineage principal requires review.',
        revision: policy.revision,
      };
    if (!local.some((r) => r.rule.decision === 'allow') && EFFECTS[effect.action].default === 'ask')
      return {
        decision: 'ask',
        reason: 'Default Ask; every lineage principal needs authority.',
        revision: policy.revision,
      };
  }
  return {
    decision: 'allow',
    ruleId: found.find((r) => r.rule.decision === 'allow')?.id || null,
    reason: 'Policy permits; existing executor grants and budget are still required.',
    revision: policy.revision,
  };
}
