import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { composerKey, drafts, sendFate, sendFailure, sendMessage, type FileScope } from '@/data';
import { refreshStateSoon, useLive } from '@/live';
import { haptic } from '@/lib';
import { composerBridge } from '@/voice';
import { useWorkspace } from '@/workspace-context';
import { draftAfterSend, planSendFailure, type FailedSend } from './composer-send';
import {
  acceptSend,
  advanceSend,
  carried,
  carry,
  sendOperation,
  subscribeCarried,
} from './composer-send-state';
import { returnSend } from './return-send';
import { sendReply } from './message-interactions-api';
import type { useComposerFiles } from './use-composer-files';

const SENT_REFRESH_MS = 250;

export function useComposerSend({
  draftKey: key,
  text,
  opening,
  dictating,
  files,
  edits,
  ensureScope,
  attachmentsBusy,
}: {
  draftKey: string;
  text: string;
  opening: boolean;
  dictating: boolean;
  files: ReturnType<typeof useComposerFiles>;
  edits: RefObject<number>;
  ensureScope: () => Promise<FileScope>;
  attachmentsBusy?: () => boolean;
}) {
  const { state, bot, chatId, setSending, refresh } = useWorkspace();
  const context = state.attention?.context ?? null;
  const client = useQueryClient();
  const { status, offline } = useLive();
  const live = status === 'live' && !offline;
  const lostSend = useRef<string | null>(null);
  const [problem, setProblem] = useState('');
  const [failed, setFailed] = useState<FailedSend>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const arrived = useSyncExternalStore(subscribeCarried, () => carried.get(key));
  useEffect(() => {
    if (!arrived) return;
    carried.delete(key);
    setProblem(arrived.problem);
    setFailed(arrived.failed);
  }, [arrived, key]);
  const recovery = chatId && files.context === context ? files.recovery(chatId) : null;
  const recoverSend = useCallback(async () => {
    if (!chatId || !bot || !context) return null;
    const result = await files.recover({ chatId, botId: bot.id, context }, sendFate);
    if (result?.fate !== 'landed') return result?.fate ?? null;
    const target = composerKey(chatId);
    if (result.cleared && drafts.get(target) === result.text) drafts.delete(target);
    await refresh();
    return result.fate;
  }, [bot, chatId, context, files, refresh]);
  useEffect(() => {
    if (chatId && files.context === context && files.unsettledSend(chatId)) void recoverSend();
  }, [chatId, context, files, files.context, recoverSend, live]);
  useEffect(() => {
    if (!live || !chatId || lostSend.current !== chatId) return;
    setProblem('');
    void recoverSend().then((fate) => {
      if (fate && fate !== 'unknown' && lostSend.current === chatId) lostSend.current = null;
    });
  }, [live, chatId, recoverSend, problem]);

  async function send(words?: string): Promise<boolean> {
    const content = words ?? text;
    if (!bot || opening || (words === undefined && dictating)) return false;
    if (attachmentsBusy?.()) {
      setProblem('Wait for processing, retry or remove failed attachments.');
      return false;
    }
    const sender = bot.id;
    const fresh = !chatId;
    const edit = edits.current;
    if (
      advanceSend({
        type: 'begin',
        intent: { content, words: words !== undefined, chatId, fresh },
      }).disposition !== 'applied'
    )
      return false;
    setProblem('');
    setFailed(null);
    lostSend.current = null;
    const started = Date.now();
    const outgoing = {
      botId: sender,
      started,
      text: fresh || words === undefined ? content : undefined,
      replyTo: chatId ? files.draft(chatId).replyTo : undefined,
    };
    setSending({ chatId, ...outgoing });
    if (words === undefined) haptic('send');
    try {
      const scope = await ensureScope();
      advanceSend({ type: 'scoped', chatId: scope.chatId });
      if (fresh && words === undefined && drafts.get(composerKey(scope.chatId)) === content)
        drafts.delete(composerKey(scope.chatId));
      const input = files.prepare(scope, content);
      const replyTo = input.replyTo ? files.draft(scope.chatId).replyTo : undefined;
      const sentFiles = files.files(scope.chatId);
      setSending({ ...outgoing, chatId: scope.chatId, replyTo, files: sentFiles });
      if (input.replyTo) await sendReply(input);
      else await sendMessage(input);
      const sameQuote =
        JSON.stringify(files.draft(scope.chatId).replyTo?.target) === JSON.stringify(input.replyTo);
      files.sent(scope, input);
      if (!fresh && words === undefined && mounted.current) {
        acceptSend(scope.chatId, { started, text: content, replyTo, files: sentFiles });
      }
      const target = composerKey(scope.chatId);
      const rest = draftAfterSend({
        words: words !== undefined,
        draft: drafts.get(target),
        content,
        sameQuote,
        edited: edits.current !== edit,
      });
      if (rest !== null) {
        drafts.set(target, rest);
        if (rest) files.text(scope.chatId, rest);
      }
      const updated = live ? refreshStateSoon(client, SENT_REFRESH_MS) : refresh();
      if (fresh) await updated.catch(() => {});
      else void updated.catch(() => {});
      return true;
    } catch (error) {
      returnSend(started);
      const failure = sendFailure(error);
      const intent = sendOperation.phase === 'sending' ? sendOperation.intent : null;
      if (intent) {
        const plan = planSendFailure(intent, failure, {
          mounted: mounted.current,
          boxEmpty: !!intent.scopeChatId && !drafts.get(composerKey(intent.scopeChatId)),
        });
        if (plan.restoreDraft && intent.scopeChatId)
          drafts.set(composerKey(intent.scopeChatId), content);
        if (plan.deliver.to === 'here') {
          if (failure.unsure) lostSend.current = intent.scopeChatId ?? intent.chatId;
          setProblem(failure.text);
          setFailed(plan.retry);
        } else if (plan.deliver.to === 'carried')
          carry(composerKey(plan.deliver.chatId), { problem: failure.text, failed: plan.retry });
      }
      if (failure.refetch) void refresh();
      return false;
    } finally {
      advanceSend({ type: 'settled' });
      setSending(null);
    }
  }

  const sendFromVoice = useEffectEvent(send);
  useEffect(() => composerBridge.register({ send: (words) => sendFromVoice(words) }), []);

  const checkSend = useCallback(async () => {
    await recoverSend();
  }, [recoverSend]);
  const dismissRecovery = () => {
    lostSend.current = null;
    if (chatId) files.forget(chatId);
  };
  const dismissProblem = () => {
    setProblem('');
    setFailed(null);
    if (!recovery || !live) dismissRecovery();
  };
  const emptied = () => {
    if (failed) dismissProblem();
    else if (recovery === 'not_landed') dismissRecovery();
  };
  return {
    send,
    failed,
    problem,
    setProblem,
    recovery,
    recoverSend: checkSend,
    dismissProblem,
    dismissRecovery,
    emptied,
    live,
  };
}
