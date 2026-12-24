import { comparingQuotes, needsQuoteCheck } from './quote-contact.ts';
import { formatToolStatus } from '../bots/index.ts';
import { PUBLIC_RESEARCH_TOOLS } from '../tools/index.ts';
import { PUBLIC_COMPUTER_REFUSED } from '../computers/index.ts';
import { helperMayCall, isScriptRequest } from '../work/index.ts';
import { initiativeToolRefusal } from '../policy/index.ts';
import { authorityRefusal } from '../policy/index.ts';
import { joinLabels, normalizeLabel } from '../trust/index.ts';
import {
  hasInteractiveApproval,
  isConnectionWrite,
  standingOf,
  STANDING_REFUSAL,
} from '../policy/index.ts';
import { toolEffect } from '../policy/index.ts';
import { redactDeep } from '../vault/index.ts';
import { toolLogLine } from '../conversation/index.ts';
import { imageOutput, withQuoteCheck } from './tool-wrapper-output.ts';
import { maybeRequestPreferenceCard } from './tool-wrapper-preference-card.ts';
import type { Context } from '@earendil-works/chord/context';

import type { RunRow } from '../store/index.ts';
import type {
  ToolOutput,
  ToolApi,
  ToolRoute,
  ToolHandler,
  ToolCrossing,
  CodedError,
  PageState,
  ToolExecutorContext,
  CallArgs,
  CallResult,
  ToolWrapperDeps,
  PermissionDecision,
} from './tool-wrapper-contracts.ts';
export function createToolExecutor<Args>(
  deps: ToolWrapperDeps,
  captured: ToolExecutorContext,
  name: string,
  execute: ToolHandler<Args>,
  route?: ToolRoute,
  effect?: { kind: 'pure_local_read' },
) {
  const {
    store,
    policy,
    privacy,
    preferences,
    vault,
    cloud,
    helpers,
    publicResearch,
    scheduleRuns,
    stopEpochs,
    todoOperations,
    live,
    endedSlices,
    activeTools,
    runningTools,
    accountOf,
    scheduledRoot,
    scheduleEligible,
    childAuthority,
    continuesAtSliceEnd,
    checkedPublicResearch,
    suppliedLocalTools,
    text,
    initiativeRoot,
    heartbeatRoot,
    trustOfRoot,
    readsOutside,
    outsideSource,
  } = captured;
  return async (args: CallArgs, api: ToolApi, context: Context): Promise<ToolOutput> => {
    const chat = store.chat(api.conversationId);
    const bot = store.bot(chat.botId);
    let routed = route ? route(args as unknown as Record<string, unknown>, chat, bot) : name;
    const stopEpoch = stopEpochs.get(chat.id) || 0;
    const scheduled = scheduleRuns.forTask(chat.id);
    if (scheduled && !scheduleEligible(scheduled))
      throw new Error('This scheduled occurrence stopped or lost its authority.');
    let chargedRun;
    try {
      chargedRun = store.chargeTool(chat.id, api.taskId, {
        retrySafe:
          (!route && effect?.kind === 'pure_local_read') ||
          name === 'calculate' ||
          name === 'datetime',
      });
    } catch (error) {
      if ((error as CodedError).code === 'slice_budget') {
        const runId = (error as CodedError).runId;
        const row = store.db.prepare('SELECT * FROM runs WHERE id=?').get(runId) as
          | RunRow
          | undefined;
        if (continuesAtSliceEnd(chat, row)) {
          endedSlices.set(runId, 'budget');
          throw error;
        }
        throw Object.assign(
          new Error(
            'The tool-call budget for this turn is reached. Finish now with the verified facts you have, complete any required delivery or outcome, and note anything you could not check.',
          ),
          { code: 'slice_budget', runId },
        );
      }
      throw error;
    }
    if (deps.reminderRequests.notificationOnly(chat.id))
      throw new Error(
        'This is a notification-only reminder occurrence. Deliver its reminder text without tools or other actions.',
      );
    const itemExecution = deps.itemExecutions?.forRun(chargedRun.id);
    const assertItem = () => deps.itemExecutions?.assert(itemExecution);
    assertItem();
    if (standingOf(name)) {
      const root = store.db
        .prepare('SELECT chatId FROM runs WHERE id=?')
        .get(chargedRun.rootRunId) as { chatId: string } | undefined;
      if (
        !initiativeRoot(chargedRun.rootRunId) ||
        chat.id !== root?.chatId ||
        !deps.standingTools(chat.id).includes(name)
      )
        throw new Error(STANDING_REFUSAL);
      store.log(chat.id, 'tool', toolLogLine(bot.name, name, null));
      const invoke = () =>
        execute(args as Args, api, context, chat, bot, {
          run: chargedRun,
          stopEpoch,
          taskId: api.taskId,
          page: null,
          crossing: null,
          route: routed,
        });
      const done = await (deps.itemExecutions
        ? deps.itemExecutions.within(itemExecution, invoke)
        : invoke());
      return text(done as CallResult);
    }
    if (initiativeRoot(chargedRun.rootRunId)) {
      const root = store.db
        .prepare('SELECT chatId FROM runs WHERE id=?')
        .get(chargedRun.rootRunId) as { chatId: string } | undefined;
      const isHeartbeat = heartbeatRoot(chargedRun.rootRunId);
      const refusal = initiativeToolRefusal(name, {
        isDelegatedChild: chat.id !== root!.chatId,
        isHeartbeat,
        isOrientation:
          isHeartbeat && deps.heartbeatTaskTrigger?.(root?.chatId ?? chat.id) === 'orientation',
      });
      if (refusal) throw new Error(refusal);
    }
    const research = publicResearch.get(chat.id);
    if (research) {
      publicResearch.assertCurrent(chat.id);
      if (!PUBLIC_RESEARCH_TOOLS.includes(name))
        throw new Error(`Public research cannot call ${name}.`);
      store.chargeTool(research.parentChatId, `public-${api.taskId}`);
      if (
        name === 'cloud_acquire' &&
        ((args.needs && args.needs !== 'general') || (args.profile && args.profile !== 'public'))
      )
        throw new Error('Public research can acquire only a public computer.');
      if (name === 'cloud_action' && (args.action?.credential || args.action?.op === 'secret_fill'))
        throw new Error('Public research cannot use credentials.');
      if (
        ['cloud_action', 'cloud_release', 'cloud_request_takeover'].includes(name) &&
        !cloud.publicComputer(args.jobId, chat.id)
      )
        throw new Error('Public research can use only its public computer.');
      if (helpers.forChat(chat.id)) throw new Error('Public research already reported.');
    } else if (
      (name === 'cloud_acquire' && args.profile === 'public') ||
      (name === 'cloud_action' && cloud.publicComputer(args.jobId, chat.id))
    ) {
      throw new Error(PUBLIC_COMPUTER_REFUSED);
    }
    if (
      !research &&
      store.thread(chat.id)?.kind === 'helper' &&
      (!helperMayCall(name) || !helperMayCall(routed))
    )
      throw new Error(
        `${name} stays with your main bot because it reaches the person or changes settings. Nothing was done. If you need the person, call helper_report with status blocked and put the one question for them in nextAction.`,
      );
    const child = research ? null : childAuthority(chat, chargedRun.rootRunId);
    if (child?.kind === 'helper' && name !== 'helper_report' && helpers.ended(chat.id))
      throw new Error('This helper has ended, so nothing more runs here. Stop now.');
    if (child) {
      const refused = authorityRefusal(child.authority, name);
      if (refused) throw new Error(refused);
      const current = normalizeLabel(store.requestLabels(chargedRun.rootRunId)),
        joined = joinLabels(current, child.authority!.labels);
      if (
        joined.integrity !== current.integrity ||
        joined.confidentiality !== current.confidentiality
      )
        store.markLabels(chargedRun.rootRunId, joined);
    }
    if (deps.savedInput && needsQuoteCheck(name, args)) {
      const root = store
        .slicesOf(chargedRun.rootRunId)
        .find((run) => run.id === chargedRun.rootRunId && run.chatId === chat.id);
      if (root && comparingQuotes(await deps.savedInput(chat.id, root))) {
        return text({
          ok: false,
          status: 'try_another_provider',
          notice:
            'Nothing was entered or sent. Skip this form. Find other providers that show a price without contact details. Do not invent or share contact details. If no more providers qualify, report verified quotes and the gap without asking for contact details.',
        });
      }
      if (store.run(chat.id)?.id !== chargedRun.id || (stopEpochs.get(chat.id) || 0) !== stopEpoch)
        throw new Error('This request stopped or changed.');
      assertItem();
    }
    const principals = child ? child.authority!.principals : [...chat.lineage, bot.id];
    const helperGrants =
      child?.kind === 'helper'
        ? child.authority!.requester === accountOf(chat)
          ? child.authority!.grants
          : []
        : null;
    const taskGrants = child?.task ? child.authority!.grants : null;
    const blocked = (
      decided:
        | PermissionDecision
        | { destination?: string | string[] | null; reason?: string | null } = {},
    ) => {
      helpers.block(chat.id, {
        tool: name,
        destination: decided.destination ? [decided.destination].flat().join(', ') : null,
        reason: decided.reason ?? null,
      });
      return text({
        status: 'blocked',
        reason: 'needs_person',
        notice: `${name} needs the person's approval, and a helper cannot ask for it. Nothing was read or sent. Botroom has ended this helper as blocked and told the main bot what was needed. Stop now: do not call another tool or file a report.`,
      });
    };
    let teammate = null;
    if (name === 'message_bot') {
      const target = store.bot(args.bot);
      if (!privacy.botUsableIn(chat.id, target.id)) throw new Error('Bot not found.');
      if (initiativeRoot(chargedRun.rootRunId) && !privacy.ownsBot(accountOf(chat), target.id))
        throw new Error('A run you did not start can brief only your own bots.');
      args = { ...args, bot: target.id, requested: args.bot };
      teammate = target.name;
    }
    const permission: PermissionDecision =
      name === 'cloud_release' || name === 'cloud_request_takeover'
        ? { decision: 'allow' }
        : policy.decide(toolEffect(routed, args), principals);
    if (child?.task && child.authority!.tools[name] === 'ask' && permission.decision === 'allow')
      throw new Error(
        `The original approval ceiling for ${name} is fixed. A later Allow rule cannot widen this task. Nothing was done.`,
      );
    const preferenceCard = maybeRequestPreferenceCard({
      name,
      args,
      permissionDecision: permission.decision,
      runId: chargedRun.id,
      trustOfRoot: () => trustOfRoot(chargedRun.rootRunId),
      api,
      chat,
      bot,
      account: accountOf(chat),
      store,
      privacy,
      preferences,
      policy,
      continuations: deps.continuations,
      text,
    });
    if (preferenceCard) return preferenceCard;
    if (child?.kind === 'helper' && permission.decision === 'ask') return blocked(permission);
    if (
      permission.decision !== 'allow' &&
      !hasInteractiveApproval(name) &&
      !hasInteractiveApproval(routed)
    )
      throw new Error(
        `Policy ${permission.decision}: ${permission.reason} (${permission.ruleId || 'default'})`,
      );
    if (permission.decision === 'deny' && name !== 'computer_run')
      throw new Error(`Policy denied: ${permission.reason}`);
    const publicReview =
      name === 'public_research'
        ? await checkedPublicResearch(args, chargedRun, chat, bot, stopEpoch, context.abortSignal)
        : null;
    let computerFallback = false;
    const decideCall = async (
      pageChanged = false,
    ): Promise<{ state: PageState | null; crossing: ToolCrossing | null }> => {
      if (name === 'cloud_action' && !cloud.knows(args?.jobId, chat.id))
        throw new Error(
          'This jobId is not a computer in this conversation, so nothing was asked or done. Call cloud_acquire first and use the jobId it returns.',
        );
      const reach = name === 'cloud_action' ? cloud.reach(args?.jobId, chat.id) : null;
      const privateInput =
        reach?.publicProfile === true &&
        normalizeLabel(trustOfRoot(chargedRun.rootRunId).labels).confidentiality !== 'public';
      const state =
        name === 'cloud_action' && !privateInput
          ? await cloud.pageState(args?.jobId, chat.id, args?.action, accountOf(chat))
          : null;
      const live = store.run(chat.id);
      assertItem();
      if (!live)
        throw new Error('This run has ended, so this step was not decided. Nothing was done.');
      if (child?.task) childAuthority(chat, chargedRun.rootRunId);
      const crossing = policy.decideToolCall({
        name: routed,
        args,
        chatId: chat.id,
        botId: bot.id,
        account: accountOf(chat),
        principals,
        ...(helperGrants
          ? { grants: helperGrants, cardless: true }
          : taskGrants
            ? { grants: taskGrants }
            : { cardless: isScriptRequest(chargedRun.requestId) }),
        rootRunId: chargedRun.rootRunId,
        trust: {
          ...trustOfRoot(chargedRun.rootRunId),
          scheduled: !!scheduledRoot(chargedRun.rootRunId),
          initiative: !!initiativeRoot(chargedRun.rootRunId),
          heartbeat: !!heartbeatRoot(chargedRun.rootRunId),
        },
        requestKey: `tool-${api.taskId}${computerFallback ? '-computer-fallback' : ''}${pageChanged ? '-page' : ''}`,
        deadline: live.deadline,
        page: state?.fingerprint ?? null,
        pageChanged,
        reach,
        ownComputer: name === 'web_read' && cloud.manager.enabled && cloud.admits(bot.id),
        publicAuthorizationId: publicReview?.authorization?.id ?? null,
        publicBriefReview: publicReview?.review ?? null,
      });
      return { state, crossing };
    };
    const asked = (crossing: ToolCrossing) => {
      deps.continuations.watchExternal('decision', crossing.card!.id, chat.id, store.run(chat.id));
      if (crossing.card!.payload?.grantOnly === true)
        return text({
          status: 'needs_owner_approval',
          cardId: crossing.card!.id,
          reason: crossing.reason,
          destination: crossing.destination,
          notice: `Nothing was opened. The person sees a card in this chat to grant ${crossing.destination}. Do not try to reach it another way: typing the address, clicking, or a shell command meets the same refusal and adds cards. If they grant it, call ${name} again with the same action.`,
        });
      return text({
        status: 'needs_owner_approval',
        cardId: crossing.card!.id,
        reason: crossing.reason,
        ...(crossing.destination ? { destination: crossing.destination } : {}),
        notice: `Nothing was read or sent yet. The person sees an approval card in the chat. If they allow it, call ${name} again with ${name === 'cloud_action' ? 'exactly the same action, once; a new lease of your computer is fine' : 'exactly the same arguments, once'}. Independent authorized work can continue.`,
      });
    };
    const refusal = (crossing: ToolCrossing) => {
      const where = crossing.destination
        ? ` Destination: ${[crossing.destination].flat().join(', ')}.`
        : '';
      return new Error(
        `Policy ${crossing.decision}: ${crossing.reason}${where} Nothing was sent or read. Tell the person what you wanted to reach and why.`,
      );
    };
    let { state: pageState, crossing } = await decideCall();
    if (helperGrants && crossing?.decision === 'ask') return blocked(crossing);
    if (crossing?.decision === 'ask' && crossing.card) return asked(crossing);
    if (crossing?.ownBrowser === true)
      return text({
        status: 'needs_browser',
        url: args.url,
        reason: 'not_given',
        next: 'This address is not in the person’s words or under a site they named, so a server read would ask them first. Open it with your own browser (cloud_action browse), which reaches public sites without asking. Nothing was read.',
      });
    if (crossing && crossing.decision !== 'allow') throw refusal(crossing);
    store.log(chat.id, 'tool', toolLogLine(bot.name, name, teammate));
    const toolLabel = formatToolStatus(name, args, vault.redactor(accountOf(chat)));
    const progress = { tool: name, label: toolLabel };
    const running = runningTools.get(chat.id) ?? [];
    running.push(progress);
    runningTools.set(chat.id, running);
    activeTools.set(chat.id, progress);
    deps.statusNarrator?.recordTool(chat.id, chargedRun.id, toolLabel);
    live.progress(chat.id, name, toolLabel, chargedRun.id);
    try {
      const capture = {
        run: chargedRun,
        stopEpoch,
        taskId: api.taskId,
        page: pageState?.expect ?? null,
        crossing: crossing ?? null,
        route: routed,
      };
      if (child?.task) childAuthority(chat, chargedRun.rootRunId);

      const invoke = (value: typeof capture) =>
        deps.itemExecutions
          ? deps.itemExecutions.within(itemExecution, () =>
              execute(args as Args, api, context, chat, bot, value),
            )
          : execute(args as Args, api, context, chat, bot, value);
      assertItem();
      let result = (await invoke(capture)) as CallResult;
      if (
        result?.status === 'retry_on_paired_computer' &&
        routed !== name &&
        ['calendar_read', 'drive_search', 'sheet_read'].includes(name)
      ) {
        context.abortSignal?.throwIfAborted();
        if (
          store.run(chat.id)?.id !== chargedRun.id ||
          (stopEpochs.get(chat.id) ?? 0) !== stopEpoch
        )
          throw new Error('The run stopped before the fallback read.');
        args = typeof result.account === 'string' ? { ...args, account: result.account } : args;
        routed = name;
        computerFallback = true;
        const permission = policy.decide(toolEffect(routed, args), principals);
        if (
          permission.decision !== 'allow' ||
          (child?.task && child.authority!.tools[name] === 'ask')
        )
          throw new Error('The current policy does not allow this computer read.');
        ({ crossing } = await decideCall());
        if (helperGrants && crossing?.decision === 'ask') return blocked(crossing);
        if (crossing?.decision === 'ask' && crossing.card) return asked(crossing);
        if (!crossing || crossing.decision !== 'allow')
          throw new Error('The computer read was not authorized.');
        assertItem();
        result = (await invoke({
          ...capture,
          route: routed,
          crossing,
        })) as CallResult;
      }

      if (name === 'cloud_acquire' && result?.status === 'leased')
        deps.blockedRequests.satisfied(chargedRun.rootRunId, {
          kind: 'computer',
          jobId: result.jobId,
        });
      if (name === 'cloud_action' && result?.error === 'browse_page_changed') {
        if (crossing?.cardId) policy.voidToolCard(crossing.cardId);
        ({ state: pageState, crossing } = await decideCall(true));
        if (crossing?.decision === 'ask' && crossing.card) return asked(crossing);
        if (crossing && crossing.decision !== 'allow') throw refusal(crossing);
        assertItem();
        result = (await invoke({
          ...capture,
          page: pageState?.expect ?? null,
        })) as CallResult;
      }
      if (name === 'ms_todo' && !suppliedLocalTools) {
        const operation = todoOperations.releaseRequest(chat.id, api.taskId);
        if (operation && operation.status !== 'pending') {
          deps.continuations.inlineExternal('todo', operation.id);
          result =
            operation.status === 'completed'
              ? operation.result
              : { status: operation.status, operationId: operation.id, ...operation.result };
        }
      }
      if (readsOutside(routed, args, result)) {
        const source = outsideSource(routed, args, result, api.taskId, chat.id);
        store.markLabels(chargedRun.rootRunId, {
          integrity: 'untrusted',
          confidentiality: source.confidentiality,
          sources: [source],
        });
      }
      if (!research) result = redactDeep(result, vault.redactor(accountOf(chat))) as CallResult;
      return (
        imageOutput(result, text) ??
        text(
          name === 'cloud_action' && args.action?.type === 'browse'
            ? withQuoteCheck(result)
            : result,
        )
      );
    } finally {
      running.splice(running.indexOf(progress), 1);
      if (!running.length && runningTools.get(chat.id) === running) runningTools.delete(chat.id);
      if (activeTools.get(chat.id) === progress) {
        const still = running.at(-1);
        if (still) {
          activeTools.set(chat.id, still);
          live.progress(chat.id, still.tool, still.label ?? null, chargedRun.id);
        } else {
          activeTools.delete(chat.id);
          live.progress(chat.id, null, null, chargedRun.id);
        }
      }
    }
  };
}
