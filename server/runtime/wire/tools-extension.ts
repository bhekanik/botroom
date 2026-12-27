import { PERSONAL_PROFILE_CAPABILITY } from '../../../workers/protocol/computer-files.ts';
import type { wireToolGroups } from './tools-groups.ts';
import type { wireToolPrompt } from './tools-prompt.ts';
import { Type } from 'typebox';
import { promptSections } from '../prompt-sections.ts';
import { deferredToolsSection } from '../deferred-tools-section.ts';
import { createToolSearchTool } from '@earendil-works/pi-durable/tool-search';
import { defineExtension, hook, GenerationTask, CompactionTask } from '@earendil-works/pi-durable';
import { createBeforeCompact } from '../../conversation/index.ts';
import { heartbeatTools, siblingRhythm } from '../../work/index.ts';
import { siblingBotId } from '../../bots/index.ts';
import { WORKSPACE_OWNER } from '../../access/index.ts';
import { normalizeLabel } from '../../trust/index.ts';
import { codeModeTools, hasCodingHarnessWorker } from '../../tools/index.ts';
import { codeModeCallable, codeModeDirectOnlyReason } from '../../policy/index.ts';
import type { ConnectorArgs } from '../../connectors/index.ts';
import type { PiHook } from '../pi-boundary.ts';
import type { Late } from './late.ts';
import type { ToolsInput } from './tools-options.ts';

type Extra = ReturnType<typeof wireToolGroups> &
  Pick<ReturnType<typeof wireToolPrompt>, 'preparePrivateContext' | 'coveredByCut'>;

export function wireToolExtension(before: ToolsInput, late: Late, extra: Extra) {
  const {
    compactionOptions,
    clock,
    toolsOnDemand,
    store,
    routineScripts,
    knowledge,
    execution,
    privacy,
    groups,
    accountOf,
    preferences,
    botNames,
    skills,
    cloud,
    connectors,
    localTools,
    scheduleRuns,
    costs,
    requestOf,
    metered,
    workScope,
    workItems,
    watches,
    helpers,
    publicResearch,
    compactions,
    constraints,
    registry,
    appGuide,
    appConnections,
    currentModel,
    humanTurn,
    tool,
    initiativeRoot,
    trustOfRoot,
  } = before;
  const {
    conversationTools,
    pageToolset,
    memory,
    botToolset,
    modelToolset,
    skillTool,
    vaultTool,
    goal,
    trustTool,
    work,
    connected,
    executionGroup,
    computers,
    everyday,
    preparePrivateContext,
    coveredByCut,
  } = extra;
  const recordedAccount = (chatId: string) =>
    before.requesters.recorded(store.run(chatId)?.rootRunId);
  registry.install(
    defineExtension({
      name: 'botroom',
      hooks: [
        (hook as PiHook)(GenerationTask, { beforeRequest: preparePrivateContext }),
        (hook as PiHook)(CompactionTask, {
          beforeCompact: (request, api, context) =>
            publicResearch.get(api.conversationId)
              ? { kind: 'decline' }
              : createBeforeCompact({
                  store,
                  privacy,
                  WORKSPACE_OWNER,
                  workScope,
                  workItems,
                  watches,
                  constraints,
                  compactions,
                  costs,
                  preferences,
                  requestOf,
                  metered,
                  clock,
                  compactionOptions,
                  flushed: (chatId) => late.contextFlush?.settled(chatId),
                  audited: (cut) => late.doctor?.cutAudited(cut),
                  coveredMessages: coveredByCut,
                })(request, api, context),
        }),
      ],
      sections: [
        ...promptSections({
          store,
          publicResearch,
          skills,
          groups,
          botNames,
          privacy,
          cloud,
          localTools,
          scheduleRuns,
          initiativeRoot,
          currentModel: (chat) => currentModel(chat),
          appGuide: (chat) => appGuide(recordedAccount(chat.id)),
          accountOf: (chat) => accountOf(chat),
          pairedTools: (chat) => {
            const account = accountOf(chat);
            const workers = execution
              .workers()
              .filter(
                (worker) =>
                  worker.account === account &&
                  !worker.revoked &&
                  worker.generalExecution &&
                  [...chat.lineage, chat.botId].every(
                    (id) => worker.botIds.includes('*') || worker.botIds.includes(id),
                  ),
              );
            return {
              localMail: workers.some(
                (worker) =>
                  worker.inventory?.connectors?.mxr || worker.capabilities.includes('tool:mxr'),
              ),
              personalProfile: workers.some(
                (worker) =>
                  worker.access === 'full' &&
                  worker.inventory.capabilities?.includes(PERSONAL_PROFILE_CAPABILITY),
              ),
            };
          },
          codingHarnessAvailable: (account) => hasCodingHarnessWorker(execution.workers(), account),
          routineScriptsFor: (botId, account) => routineScripts.promptIndex(botId, account),
          heartbeatContext: (botId, account) => late.heartbeats?.contextFor(botId, account) ?? null,
          get reminderRequests() {
            return late.reminderRequests;
          },
          get people() {
            return late.people;
          },
        }),
        deferredToolsSection(store, (name, conversationId) => {
          if (name === 'heartbeat_outcome')
            return Boolean(conversationId && late.heartbeats?.isHeartbeatTask(conversationId));
          if (name === 'set_heartbeat') {
            if (!conversationId) return false;
            if (late.heartbeats?.isHeartbeatTask(conversationId)) return true;
            try {
              const chat = store.chat(conversationId);
              return Boolean(late.heartbeats?.row(chat.botId));
            } catch {
              return false;
            }
          }
          if (name === 'whatsapp_send') {
            if (!conversationId) return false;
            try {
              const acc = recordedAccount(conversationId);
              return Boolean(acc && before.whatsapp.isConnected(acc));
            } catch {
              return false;
            }
          }
          if (appConnections.isOptionalTool(name)) {
            if (!conversationId) return false;
            try {
              return !appConnections.hiddenTools(recordedAccount(conversationId)).includes(name);
            } catch {
              return false;
            }
          }
          return true;
        }),
      ],
      tools: [
        ...(toolsOnDemand ? [createToolSearchTool()] : []),
        ...skillTool.load,
        ...memory.knowledgeSearch,
        ...conversationTools.journal,
        ...conversationTools.results,
        ...memory.knowledge,
        ...conversationTools.ask,
        ...vaultTool.requestCredential,
        ...conversationTools.userRequests,
        ...vaultTool.listSecrets,
        ...botToolset.appStatus,
        ...connected.personal,
        tool(
          'sheet_create',
          'Make one new Google Sheet in the person’s own Drive, with its rows and a frozen header, and an optional highlight on some rows. The first row of values is the header. Use it when the person asks for a sheet that does not exist yet; it can only create, so it needs no approval, and it cannot share, overwrite or address anyone. It cannot change an existing sheet: to change one, use google_sheets_update, which asks. The result has the sheet’s link: give it to the person. Cell values are text or numbers, stored exactly as given (a value starting with = stays text, not a formula). At most 200 cells. No other formatting: only the frozen header and one highlight on each row you choose. There is no limit on sheets, but many are clutter: the person can delete everything a request made from the Library. A removed result means Google’s sharing made the new sheet visible to others, so it was deleted: tell the person and ask. A pending result means it is still running and the outcome arrives automatically. A needs_review result means the sheet may or may not exist: tell them to check their Drive, and never retry it yourself. A partly_done result means the sheet exists but a step failed: give the link and say what is missing.',
          Type.Object(
            {
              title: Type.String({
                minLength: 1,
                maxLength: 100,
                description: 'The spreadsheet’s title.',
              }),
              values: Type.Array(
                Type.Array(Type.Union([Type.String({ maxLength: 1000 }), Type.Number()]), {
                  minItems: 1,
                  maxItems: 200,
                }),
                {
                  minItems: 1,
                  maxItems: 200,
                  description:
                    'Rows of cell values. The first row is the header, like [["Place", "Price"], ["Flat A", 950]].',
                },
              ),
              highlight: Type.Optional(
                Type.Array(Type.Integer({ minimum: 1, maximum: 199 }), {
                  maxItems: 10,
                  description:
                    'Data rows to highlight, by number under the header (1 is the first data row), each once. Use it for the one pick, not for decoration.',
                }),
              ),
              account: Type.Optional(
                Type.String({
                  minLength: 3,
                  maxLength: 254,
                  description: 'Google email, only when more than one is signed in.',
                }),
              ),
            },
            { additionalProperties: false },
          ),
          (args: ConnectorArgs, api, _ctx, chat, bot) =>
            connectors.write('sheet_create', args, {
              chat,
              bot,
              account: accountOf(chat),
              taskId: api.taskId,
              run: store.run(chat.id),
              continuations: late.continuations,
            }),
          true,
        ),
        ...connected.calendarMail,
        ...connected.appReads,
        ...connected.appWrites,
        ...executionGroup.jobs,
        ...computers.cloud,
        ...botToolset.roster,
        ...modelToolset,
        ...work.delegation,
        ...memory.remember,
        ...conversationTools.saveToLibrary,
        ...work.ledger,
        ...everyday.publicResearch,
        ...work.helpers,
        ...memory.constraints,
        ...botToolset.self,
        ...everyday.web,
        ...conversationTools.showHtml,
        ...pageToolset,
        ...everyday.lookups,
        ...codeModeTools({
          tool,
          Type,
          deps: {
            routineScripts,
            accountOf,
            humanTurn,
            trustOfRoot,
            markLabels: (rootRunId, labels) => store.markLabels(rootRunId, labels),
            scriptRuns: late.scriptRuns,
            callableTool: (name, args) => codeModeCallable(name, args),
            directOnlyReason: (name) => codeModeDirectOnlyReason(name),
            hiddenTools: (chat) => new Set(appConnections.hiddenTools(accountOf(chat))),
            toolDefinitions: () => late.toolDefinitions as never,
          },
        }),
        ...botToolset.preferences,
        ...trustTool.proposals,
        ...goal.goal,
        ...botToolset.timezone,
        ...skillTool.propose,
        ...work.schedules,
        ...heartbeatTools({
          tool,
          Type,
          get heartbeats() {
            return late.heartbeats;
          },
          accountOf,
          ownsBot: (account, botId) => privacy.ownsBot(account, botId),
          siblingBotId: (chat, bot, ref) =>
            siblingBotId(
              { store, privacy },
              {
                account: accountOf(chat),
                chatId: chat.id,
                actingBotId: bot.id,
              },
              ref,
            ),
          changeSibling: (botId, account, patch) =>
            siblingRhythm(store, late.heartbeats).change(botId, account, patch),
          isUnattended: (_chat, run) => Boolean(run && trustOfRoot(run.rootRunId).unattended),
          isTainted: (run) => Boolean(run && trustOfRoot(run.rootRunId).untrusted),
          taintConfidentiality: (run) => {
            if (!run) return null;
            const trust = trustOfRoot(run.rootRunId);
            return trust.untrusted ? normalizeLabel(trust.labels).confidentiality : null;
          },
          onChanged: () => late.live?.touch(),
        }),
        ...work.calls,
        ...work.standing,
      ],
    }),
  );
}
