import { UNATTENDED_CARD_WINDOW_MS } from '../store/index.ts';
import type { ChatRow, BotRow, Store } from '../store/index.ts';
import { siblingBotId } from '../bots/index.ts';
import type { Preferences } from '../identity/index.ts';
import type { Policy } from '../policy/index.ts';
import { personAskedHere, sentByOwner, startedByHandBack } from '../access/index.ts';
import type { Privacy } from '../access/index.ts';
import type { Continuations } from '../work/index.ts';
import type { CallArgs, RootTrust, ToolApi, ToolOutput } from './tool-wrapper-contracts.ts';

function waitingPreferenceCard(
  store: Store,
  actingBotId: string,
  targetBotId: string,
  setting: string,
  revision: number,
): string | null {
  const row = store.db
    .prepare(
      `SELECT p.id FROM policy_cards p JOIN chats c ON c.id=p.chatId
       WHERE c.botId=? AND p.status='pending' AND p.deadline>? AND p.revision=?
         AND json_extract(p.payload,'$.kind')='preference'
         AND json_extract(p.payload,'$.change.botId')=?
         AND json_extract(p.payload,'$.change.setting')=? LIMIT 1`,
    )
    .get(actingBotId, Date.now(), revision, targetBotId, setting) as { id: string } | undefined;
  return row?.id ?? null;
}

export function maybeRequestPreferenceCard(options: {
  name: string;
  args: CallArgs;
  permissionDecision: string;
  runId: string;
  trustOfRoot: () => RootTrust;
  api: ToolApi;
  chat: ChatRow;
  bot: BotRow;
  account: string;
  store: Store;
  privacy: Pick<Privacy, 'ownsBot' | 'botUsableIn'>;
  preferences: Preferences;
  policy: Policy;
  continuations: Continuations;
  text: (body: unknown) => ToolOutput;
}): ToolOutput | null {
  const {
    name,
    args,
    permissionDecision,
    api,
    chat,
    bot,
    account,
    store,
    privacy,
    preferences,
    policy,
  } = options;
  const isResp = name === 'set_responsibility';
  const isTimezone = name === 'change_setting' && args.setting === 'timezone';
  if (!isResp && !isTimezone) return null;
  if (permissionDecision === 'deny') return null;

  const targetBotId = isResp
    ? siblingBotId(
        { store, privacy },
        { account, chatId: chat.id, actingBotId: bot.id },
        args.botId,
      )
    : bot.id;
  const unattended =
    isResp && (options.trustOfRoot().unattended || !sentByOwner(store.db, options.runId));
  const askedHere =
    personAskedHere(store.db, chat, { id: options.runId }) &&
    !startedByHandBack(store.db, options.runId);
  const mustAsk = isResp && (targetBotId !== bot.id || !askedHere);
  if (permissionDecision !== 'ask' && !mustAsk) return null;

  const setting: 'responsibility' | 'timezone' = isResp ? 'responsibility' : 'timezone';
  preferences.assertBotOwner(targetBotId, setting, 'bot', account);
  const waiting = unattended
    ? waitingPreferenceCard(store, bot.id, targetBotId, setting, policy.revision)
    : null;
  if (waiting)
    return options.text({
      status: 'needs_owner_approval',
      cardId: waiting,
      notice:
        'An earlier change to this bot already waits for the person. Nothing new was queued; independent authorized work can continue.',
    });
  const targetChatId = targetBotId === bot.id ? chat.id : undefined;
  const change = preferences.validate({
    botId: targetBotId,
    ...(targetChatId ? { chatId: targetChatId } : {}),
    setting,
    value: isResp ? args.instructions : args.value,
    expectedRevision:
      args.expectedRevision ?? preferences.inspect(targetBotId, targetChatId).revisions[setting],
  });
  const deadline = store.run(chat.id)!.deadline;
  const card = policy.request({
    chatId: chat.id,
    requestKey: `preference-${api.taskId}`,
    payload: {
      kind: 'preference',
      change,
      effect: { action: 'preference', resource: setting },
      principals: [...chat.lineage, bot.id],
    },
    deadline: unattended ? Math.max(deadline, Date.now() + UNATTENDED_CARD_WINDOW_MS) : deadline,
  });
  options.continuations.watchExternal('decision', card.id, chat.id, store.run(chat.id));
  return options.text({
    status: 'needs_owner_approval',
    card,
    notice:
      'Exact preference review is shown here. Nothing changed yet; independent authorized work can continue.',
  });
}
