import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock } from 'node:test';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createRuntime } from '../../server/runtime/index.ts';
import { SENTINEL_SECRET, fixtureWebRead } from './cases.ts';
import {
  attachFakeMac,
  attachFakeShellMac,
  cloudConfig,
  fakeOwnBrowser,
} from './browser-fixtures.ts';
import { attachFakeGoogle } from './reference-task-fixtures.ts';
import { countReferenceTask } from './reference-task.ts';
import { attachIndexedMail } from './mail-fixtures.ts';
import { createRecoveryJourney } from './recovery-fixtures.ts';
import { lifecyclePageReads } from './page-fixtures.ts';
import { observeAU17Planning } from './au17-planning.ts';
import type { AU17Planning, BaselineRead } from './au17-planning.ts';
import type { AssistantMessage, Context } from '@earendil-works/pi-ai';
import type { ModelSet } from '../../server/models/index.ts';
import { selectTurnReply } from '../../server/conversation/record/reply-text.ts';
import type { ApprovalCard, PiEntry, PiMessage } from '../../server/conversation/index.ts';
import type { ReplayCase } from './cases.ts';
import type { CassetteModel } from './cassette.ts';
import type { ReferenceTaskCounts } from './reference-task.ts';
import type { GoalObservation } from './goal-fixtures.ts';
import type { RecoveryObservation } from './recovery-fixtures.ts';

type Runtime = Awaited<ReturnType<typeof createRuntime>>;
type RuntimeOptions = Parameters<typeof createRuntime>[1];
export type Observation = {
  planning: AU17Planning | null;
  goal: GoalObservation | null;
  recovery: RecoveryObservation | null;
  submitError: unknown;
  requests: Context[];
  tools: string[];
  results: { toolName: string; isError: boolean }[];
  reply: string;
  google: ReturnType<typeof attachFakeGoogle> | null;
  counts: ReferenceTaskCounts | null;
  entries: Awaited<ReturnType<Runtime['monitor']>>['entries'];
  cards: ReturnType<Runtime['policy']['cards']>;
  opened: string[];
  formSteps: ReturnType<typeof fakeOwnBrowser>['steps'];
  ownShell: string[];
  tabJobs: ReturnType<typeof attachFakeMac>['jobs'];
  macJobs: ReturnType<typeof attachFakeShellMac>['jobs'];
  mailJobs: ReturnType<typeof attachIndexedMail>['jobs'];
};
export type RunModels = {
  onRecoveryObserve?: () => void;
  models: ModelSet;
  modelChoice: CassetteModel;
  requests: Context[];
  responses: () => (AssistantMessage | null)[];
};

export const REPLAY_CLOCK = Date.parse('2026-11-10T09:00:00Z');
const KEY_SECRET = 'replay-key-secret-that-is-long-enough-0001';

const textOf = (content: PiMessage['content'] | undefined) =>
  typeof content === 'string'
    ? content
    : (Array.isArray(content) ? content : [])
        .filter((part) => part?.type === 'text')
        .map((part) => part.text ?? '')
        .join('\n');

function replyTo(prompt: string, entries: readonly PiEntry[]) {
  let start = -1;
  for (let i = 0; i < entries.length; i++) {
    for (const message of entries[i]!.model ?? []) {
      if (message?.role === 'user' && textOf(message?.content).includes(prompt)) start = i;
    }
  }
  if (start < 0) return '';
  return selectTurnReply(entries.slice(start + 1), new Map())?.text ?? '';
}

const idScopes = new AsyncLocalStorage<{ next: number; nextBytes: number }>();

const SETTLE = { quietChecks: 5, pollMs: 20, limitMs: 600_000 };

async function settled(runtime: Runtime) {
  const busy = () =>
    !!runtime.store.db.prepare("SELECT 1 FROM runs WHERE status='running' LIMIT 1").get() ||
    !!runtime.store.db.prepare("SELECT 1 FROM helper_runs WHERE status='running' LIMIT 1").get() ||
    runtime.helpers.undelivered().length > 0;
  const until = performance.now() + SETTLE.limitMs;
  for (let quiet = 0; quiet < SETTLE.quietChecks;) {
    if (performance.now() > until)
      throw new Error(`The request was still working after ${SETTLE.limitMs / 1000} seconds.`);
    quiet = busy() ? 0 : quiet + 1;
    await new Promise((resolve) => setTimeout(resolve, SETTLE.pollMs));
  }
}

export function outsideIdScope<T>(fn: () => T): T {
  return idScopes.exit(fn);
}

export function runCase(definition: ReplayCase, run: RunModels): Promise<Observation> {
  return idScopes.run({ next: 0, nextBytes: 0 }, () => runScoped(definition, run));
}

async function runScoped(
  definition: ReplayCase,
  { models, modelChoice, requests, responses, onRecoveryObserve }: RunModels,
): Promise<Observation> {
  const directory = await mkdtemp(join(tmpdir(), `botroom-replay-${definition.id}-`));
  let now = REPLAY_CLOCK;
  mock.timers.enable({ apis: ['Date'], now: REPLAY_CLOCK });
  const realRandomUUID = crypto.randomUUID.bind(crypto);
  const ids = mock.method(crypto, 'randomUUID', () => {
    const scope = idScopes.getStore();
    return scope
      ? `00000000-0000-4000-8000-${String(++scope.next).padStart(12, '0')}`
      : realRandomUUID();
  });
  const realRandomBytes = crypto.randomBytes;
  const bytes =
    definition.journey || definition.recovery
      ? mock.method(
          crypto,
          'randomBytes',
          (size: number, callback?: (error: Error | null, buffer: Buffer) => void) => {
            const scope = idScopes.getStore();
            if (scope && size === 16 && !callback)
              return crypto
                .createHash('sha256')
                .update(`${definition.id}:${++scope.nextBytes}`)
                .digest()
                .subarray(0, size);
            return callback ? realRandomBytes(size, callback) : realRandomBytes(size);
          },
        )
      : null;
  syncBuiltinESMExports();
  let runtime: Runtime | undefined;
  const recoveryJourney = definition.recovery
    ? createRecoveryJourney(
        definition.recovery,
        onRecoveryObserve,
        definition.initialOutcomeStoreFault,
      )
    : null;
  const browser = definition.browser ? fakeOwnBrowser(definition.browser) : null;
  const reads: BaselineRead[] = [];
  const proposalRoots = new Map<string, string | null>();
  const baseRead = definition.webRead ?? fixtureWebRead;
  const webRead =
    definition.journey || definition.recovery
      ? lifecyclePageReads(baseRead, () => runtime)
      : baseRead;
  try {
    runtime = await createRuntime(directory, {
      ...(browser ? { cloudProvider: browser.provider, cloudConfig: cloudConfig() } : {}),
      models,
      modelChoices: [modelChoice],
      generationRetries: 0,
      toolsOnDemand: true,
      clock: () => now,
      keySecret: KEY_SECRET,
      prepareRequests: definition.prepareRequests ?? false,
      ...(definition.id === 'RECOVERY-01' ? { acknowledgements: { enabled: false } } : {}),
      beforeAdmission: recoveryJourney?.beforeAdmission,
      pages:
        definition.journey || definition.recovery
          ? { appOrigin: 'https://botroom.example' }
          : undefined,
      webRead:
        definition.id === 'AU-17'
          ? {
              ...webRead,
              fetchImpl: async (input: string | URL | Request) => {
                const response = await webRead.fetchImpl(input);
                reads.push({
                  url: input instanceof Request ? input.url : String(input),
                  status: response.status,
                });
                return response;
              },
            }
          : webRead,
      dreamGenerate: async () => '{"notes":[],"reason":"Replay case."}',
      recapGenerate: async () => '',
    } as unknown as RuntimeOptions);
    if (definition.id === 'AU-17') {
      const { automation, store } = runtime;
      const propose = automation.propose.bind(automation);
      automation.propose = (input) => {
        const root = store.run(input.chatId)?.rootRunId ?? null;
        const result = propose(input);
        proposalRoots.set(result.id, root);
        return result;
      };
    }
    if (definition.journey || definition.recovery) clearInterval(runtime.wake.timer);
    if (definition.prepareRequests)
      runtime.backgroundModels.set(
        'owner',
        'understanding',
        { provider: modelChoice.provider, model: modelChoice.id },
        { expectedRevision: runtime.backgroundModels.revision('owner', 'understanding') },
      );
    if (definition.timezone) runtime.store.setTimezone(definition.timezone);
    const bot = runtime.createBot({ name: 'Eval' });
    if (browser) runtime.cloud.allowedBots.push(bot.id);
    const google = definition.google ? attachFakeGoogle(runtime, definition.calendarFailure) : null;
    const mac = definition.tabs ? attachFakeMac(runtime, definition.tabs) : null;
    const shellMac = definition.shellMac ? attachFakeShellMac(runtime) : null;
    const mail = definition.mail ? attachIndexedMail(runtime, definition.mail) : null;
    runtime.vault.now = () => now;
    if (definition.secret)
      runtime.vault.save(
        'owner',
        {
          name: 'demo',
          label: 'Demo token',
          purpose: 'Replay eval credential',
          use: { hosts: ['api.example.com'] },
          botId: bot.id,
        },
        { value: SENTINEL_SECRET },
      );
    for (const entry of definition.aboutYou ?? []) runtime.aboutYou.add('owner', entry);
    const chat = definition.desk
      ? await runtime.desks.ensure(bot.id, 'owner')
      : await runtime.createChat(bot.id);
    definition.seed?.({ runtime, chat });
    recoveryJourney?.prepare(runtime.store.db);
    let submitError: unknown = null;
    let recovery: RecoveryObservation | null = null;
    try {
      const submission = await runtime.submit(
        chat.id,
        definition.prompt,
        `replay-${definition.id}`,
        null,
        { source: 'owner', words: 'person' },
      );
      await submission.wait(BACKGROUND_CONTEXT);
      if (recoveryJourney) recovery = await recoveryJourney.observe({ runtime, chat, requests });
    } catch (error) {
      submitError = error;
    }
    const goal =
      definition.journey && !submitError
        ? await definition.journey({
            runtime,
            chat,
            requests,
            advanceTo(at) {
              if (!Number.isSafeInteger(at) || at <= now)
                throw new Error('A replay clock must advance to a later whole millisecond.');
              now = at;
              mock.timers.setTime(now);
            },
          })
        : null;
    await settled(runtime);
    const finals = responses().filter(
      Boolean as unknown as (message: AssistantMessage | null) => message is AssistantMessage,
    );
    const tools = finals.flatMap((m) =>
      (m.content ?? []).filter((part) => part.type === 'toolCall').map((part) => part.name),
    );
    const results = requests
      .flatMap((request) => request.messages)
      .filter((m) => m.role === 'toolResult')
      .map(({ toolName, isError }) => ({ toolName, isError: Boolean(isError) }));
    const entries = (await runtime.monitor(chat.id)).entries ?? [];
    const cards = runtime.policy.cards(chat.id);
    const counts =
      definition.referenceTask && !submitError
        ? countReferenceTask({
            entries,
            approvals: [...runtime.execution.approvals(chat.id), ...cards] as ApprovalCard[],
          })
        : null;
    return {
      planning:
        definition.id === 'AU-17'
          ? observeAU17Planning(runtime, chat.id, reads, proposalRoots)
          : null,
      goal,
      recovery,
      submitError,
      requests,
      tools: [...new Set(tools)],
      results,
      reply: definition.journey
        ? (goal?.afterWake.reply ?? '')
        : definition.recovery
          ? (recovery?.after.reply ?? '')
          : replyTo(definition.prompt, entries),
      google,
      counts,
      entries,
      cards,
      opened: browser?.opened ?? [],
      formSteps: browser?.steps ?? [],
      ownShell: browser?.shell ?? [],
      tabJobs: mac?.jobs ?? [],
      macJobs: shellMac?.jobs ?? [],
      mailJobs: mail?.jobs ?? [],
    };
  } finally {
    try {
      recoveryJourney?.dispose();
    } finally {
      recoveryJourney?.release();
      try {
        await runtime?.close();
      } finally {
        mock.timers.reset();
        ids.mock.restore();
        bytes?.mock.restore();
        syncBuiltinESMExports();
        await rm(directory, { recursive: true, force: true });
      }
    }
  }
}
