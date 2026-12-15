import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { randomUUID } from 'node:crypto';
import { createRuntime } from '../../server/runtime/index.ts';
import { toolEffect } from '../../server/policy/index.ts';
import { TOOL_SINKS } from '../../server/policy/index.ts';
import { helperMayCall } from '../../server/work/index.ts';
import { initiativeAllows } from '../../server/policy/index.ts';
import { joinLabels, normalizeLabel, capabilityLive, ALL_BOTS } from '../../server/trust/index.ts';
import type { Policy } from '../../server/policy/index.ts';

type Runtime = Awaited<ReturnType<typeof createRuntime>>;
type Context = { policy: Policy; store: Runtime['store']; budgets: Runtime['budgets'] };
type Parent = {
  runId: string;
  rootRunId: string;
  account: string;
  principals: string[];
  tools: string[];
  deadline: number;
  unattended: boolean;
  initiative: boolean;
};
type Label = ReturnType<typeof normalizeLabel>;
type Request = {
  labels?: Label;
  expiresAt?: number;
  authority: string;
  allowlist: string[] | null;
} & ({ kind: 'helper'; childBotId?: undefined } | { kind: 'teammate'; childBotId: string });
type Authority = Exclude<ReturnType<typeof attenuate>, { refused: string }>;
type Effect = ReturnType<typeof toolEffect>;

const ITERATIONS = Number(process.argv[2] ?? 300);
const RANK = { deny: 0, ask: 1, allow: 2 };

export function attenuate(
  { policy, store, budgets }: Context,
  parent: Parent,
  request: Request,
  now = Date.now(),
) {
  const childPrincipals =
    request.kind === 'teammate' ? [...parent.principals, request.childBotId] : parent.principals;
  const offered = parent.tools.filter(
    (name) =>
      (!request.allowlist || request.allowlist.includes(name)) &&
      (!parent.initiative || initiativeAllows(name)),
  );
  const tools: Record<string, string> = {},
    perCall: string[] = [];
  for (const name of offered) {
    let effect: Effect;
    try {
      effect = toolEffect(name, {});
    } catch {
      continue;
    }
    const answer = policy.decide(effect, childPrincipals),
      decided = answer.decision;
    if (decided === 'deny' && /Invalid effect/.test(answer.reason ?? '')) {
      tools[name] = 'per_call';
      perCall.push(name);
      continue;
    }
    if (decided !== 'deny') tools[name] = decided;
  }
  if (!Object.keys(tools).length)
    return {
      refused: 'attenuation',
      reason: 'Not allowed: this task needs more than this conversation has.',
    };
  const labels = joinLabels(
    normalizeLabel(store.requestLabels(parent.rootRunId)),
    request.labels ?? normalizeLabel(store.requestLabels(parent.rootRunId)),
  );
  const grants =
    request.kind === 'helper'
      ? []
      : policy
          .capabilitiesFor(parent.account, request.childBotId, now)
          .filter(
            (cap) =>
              capabilityLive(cap, now) &&
              (cap.botId === request.childBotId ||
                cap.botId === ALL_BOTS ||
                parent.principals.includes(cap.botId)),
          )
          .map((cap) => cap.id);
  const cap = budgets.overallCap(parent.account);
  const spend =
    cap === null
      ? null
      : Math.max(
          0,
          cap - Object.values(budgets.overallSpend(parent.account)).reduce((a, b) => a + b, 0),
        );
  return {
    computedAt: now,
    fromRunId: parent.runId,
    rootRunId: parent.rootRunId,
    requester: parent.account,
    audience: parent.account,
    tools,
    perCall,
    authority: request.authority,
    grants,
    labels,
    spendCeilingMicros: spend,
    computer: request.kind === 'helper' ? null : 'own',
    unattended: parent.unattended,
    expiresAt: Math.min(parent.deadline, request.expiresAt ?? Infinity),
  };
}

export function onePolicyRead(policy: Policy): Policy {
  const rules = policy.rules(),
    revision = policy.revision,
    view = Object.create(policy);
  Object.defineProperty(view, 'revision', { value: revision });
  view.rules = () => rules;
  return view;
}

function subsetHolds(
  { policy, store }: Context,
  parent: Parent,
  request: Request,
  child: Authority,
  sampleArgs: [string, Record<string, unknown>][],
) {
  const failures: string[] = [];
  for (const name of Object.keys(child.tools))
    if (!parent.tools.includes(name)) failures.push(`tool ${name} not offered to the parent`);
  const parentLabel = normalizeLabel(store.requestLabels(parent.rootRunId));
  if (
    joinLabels(parentLabel, child.labels).integrity !== child.labels.integrity ||
    joinLabels(parentLabel, child.labels).confidentiality !== child.labels.confidentiality
  )
    failures.push('labels less strict than the parent');
  if (child.expiresAt > parent.deadline) failures.push('outlives the parent');
  if (request.kind === 'helper' && child.grants.length) failures.push('a helper carries a grant');
  const childPrincipals =
    request.kind === 'teammate' ? [...parent.principals, request.childBotId] : parent.principals;
  for (const [name, args] of sampleArgs) {
    if (!child.tools[name]) continue;
    let effect: Effect;
    try {
      effect = toolEffect(name, args);
    } catch {
      continue;
    }
    if (
      RANK[policy.decide(effect, childPrincipals).decision as keyof typeof RANK] >
      RANK[policy.decide(effect, parent.principals).decision as keyof typeof RANK]
    )
      failures.push(`${name} ${JSON.stringify(args)} wider in the child`);
  }
  return failures;
}

const stats = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b),
    at = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
  const round = (v: number) => Math.round(v * 1000) / 1000;
  return {
    n: sorted.length,
    p50Ms: round(at(0.5)),
    p95Ms: round(at(0.95)),
    p99Ms: round(at(0.99)),
    maxMs: round(sorted.at(-1)!),
  };
};
const time = (fn: () => unknown, n: number) => {
  for (let i = 0; i < 20; i++) fn();
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = performance.now();
    fn();
    out.push(performance.now() - t);
  }
  return out;
};

async function main() {
  for (const name of ['log', 'warn', 'error'] as const) console[name] = () => {};
  const dir = await mkdtemp(join(tmpdir(), 'botroom-s73-'));
  const runtime = await createRuntime(dir, {
    modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted' }],
  });
  try {
    const { policy, store, budgets } = runtime;
    const lead = runtime.createBot({ name: 'Lead' }, 'owner'),
      chef = runtime.createBot({ name: 'Chef' }, 'owner'),
      pa = runtime.createBot({ name: 'PA' }, 'owner');
    const rootRunId = `root-${randomUUID()}`;
    store.markLabels(rootRunId, {
      integrity: 'untrusted',
      confidentiality: 'private',
      sources: [{ kind: 'web', id: 'x', name: 'example.com', url: 'https://example.com/' }],
    });
    budgets.setOverall('owner', 25);
    const allTools = Object.keys(TOOL_SINKS);
    const parent: Parent = {
      runId: rootRunId,
      rootRunId,
      account: 'owner',
      principals: [pa.id, lead.id],
      tools: allTools,
      deadline: Date.now() + 10 * 60_000,
      unattended: false,
      initiative: false,
    };
    const sampleArgs: [string, Record<string, unknown>][] = [
      ['web_read', { url: 'https://h1.example.com/a' }],
      ['web_read', { url: 'https://h7.example.com/a' }],
      ['message_bot', { bot: chef.id }],
      ['web_search', {}],
      ['knowledge_search', {}],
      ['remember', {}],
      ['computer_run', { command: 'ls' }],
      ['change_setting', { setting: 'timezone' }],
    ];

    let rulesSaved = 0,
      capsSaved = 0;
    const actions: [string, (i: number) => string][] = [
      ['web_read', (i) => `h${i}.example.com`],
      ['inspect', (i) => (i % 2 ? 'knowledge_search' : 'weather')],
      ['memory', () => 'remember'],
      ['delegate', () => chef.id],
    ];
    const seedRules = (target: number) => {
      for (; rulesSaved < target; rulesSaved++) {
        const [action, resource] = actions[rulesSaved % actions.length]!;
        const botId = [null, lead.id, chef.id, pa.id][rulesSaved % 4];
        const decision = ['allow', 'deny', 'ask'][rulesSaved % 3];
        const rule = {
          scope: botId ? 'bot' : 'global',
          ...(botId ? { botId } : {}),
          action,
          decision,
          resource: resource(rulesSaved),
        };
        try {
          policy.save({ rule, expectedRevision: policy.revision }, false);
        } catch {
          policy.save(
            { rule: { ...rule, decision: 'deny' }, expectedRevision: policy.revision },
            false,
          );
        }
      }
    };
    const seedCaps = (target: number) => {
      for (; capsSaved < target; capsSaved++) {
        const botId = [chef.id, lead.id, ALL_BOTS][capsSaved % 3]!;
        policy.grantCapability({
          account: 'owner',
          botId,
          sink: 'net.read',
          scope: { hosts: [`c${capsSaved}.example.com`], methods: ['GET'] },
          dataClass: 'public',
          expiresAt: null,
          createdBy: 'owner',
        });
      }
    };
    store.db.exec(
      `INSERT INTO delegated_runs (id, rootRunId, parentChatId, targetBotId, requestId, status, startedAt) VALUES ('s73', '${rootRunId}', 'chat', '${chef.id}', 's73', 'running', 0)`,
    );
    const storeStatement = store.db.prepare(
      'UPDATE delegated_runs SET authorityJson=?, labelsJson=? WHERE requestId=?',
    );

    const results: Record<string, unknown>[] = [];
    for (const [ruleCount, capCount] of [
      [0, 0],
      [50, 20],
      [500, 200],
      [2000, 500],
    ] as const) {
      seedRules(ruleCount);
      seedCaps(capCount);
      const ctx = { policy, store, budgets };
      const helperReq: Request = {
        kind: 'helper',
        allowlist: allTools.filter(helperMayCall),
        authority: 'act',
      };
      const teammateReq: Request = {
        kind: 'teammate',
        childBotId: chef.id,
        allowlist: null,
        authority: 'act',
      };
      const helperChild = attenuate(ctx, parent, helperReq) as Authority,
        teammateChild = attenuate(ctx, parent, teammateReq) as Authority;
      const failures = [
        ...subsetHolds(ctx, parent, helperReq, helperChild, sampleArgs),
        ...subsetHolds(ctx, parent, teammateReq, teammateChild, sampleArgs),
      ];
      results.push({
        rules: policy.rules().length,
        capabilities: policy.capabilitiesFor('owner').length,
        parentTools: allTools.length,
        helper: {
          tools: Object.keys(helperChild.tools).length,
          ...stats(time(() => attenuate(ctx, parent, helperReq), ITERATIONS)),
        },
        teammate: {
          tools: Object.keys(teammateChild.tools).length,
          grants: teammateChild.grants.length,
          ...stats(time(() => attenuate(ctx, parent, teammateReq), ITERATIONS)),
        },
        teammateOneRead: {
          same:
            JSON.stringify({
              ...attenuate({ ...ctx, policy: onePolicyRead(policy) }, parent, teammateReq),
              computedAt: 0,
            }) === JSON.stringify({ ...teammateChild, computedAt: 0 }),
          ...stats(
            time(
              () => attenuate({ ...ctx, policy: onePolicyRead(policy) }, parent, teammateReq),
              ITERATIONS,
            ),
          ),
        },
        helperOneRead: stats(
          time(
            () => attenuate({ ...ctx, policy: onePolicyRead(policy) }, parent, helperReq),
            ITERATIONS,
          ),
        ),
        teammateAndStore: stats(
          time(() => {
            const a = attenuate(ctx, parent, teammateReq);
            storeStatement.run(JSON.stringify(a), JSON.stringify(a.labels), 's73');
          }, ITERATIONS),
        ),
        storedBytes: JSON.stringify(teammateChild).length,
        shippedMessageBotChecks: stats(
          time(() => {
            policy.decide(toolEffect('message_bot', { bot: chef.id }), parent.principals);
            policy.decide(toolEffect('message_bot', { bot: chef.id }), parent.principals);
          }, ITERATIONS),
        ),
        oneDecide: stats(
          time(
            () =>
              policy.decide({ action: 'web_read', resource: 'h1.example.com' }, parent.principals),
            ITERATIONS,
          ),
        ),
        oneRulesRead: stats(time(() => policy.rules(), ITERATIONS)),
        subsetFailures: failures,
      });
    }
    return {
      recordedAt: new Date().toISOString(),
      node: process.version,
      iterations: ITERATIONS,
      results,
    };
  } finally {
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  }
}

const out = await main();
process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
process.exit(0);
