import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { composerKey, drafts, type FileScope } from '@/data';
import { useDictation } from '@/voice';
import { useWorkspace } from '@/workspace-context';
import { dictatedInto } from './composer-send-state';
import { draftWhileSending, typedSince } from './composer-send';
import { useComposerFiles } from './use-composer-files';

export function useComposerDraft() {
  const { state, bot, chatId, sending, openDesk } = useWorkspace();
  const edits = useRef(0);
  const context = state.attention?.context ?? null;
  const files = useComposerFiles(context);
  useSyncExternalStore(drafts.subscribe, drafts.snapshot);
  const key = composerKey(chatId ?? bot!.id);
  const draft = drafts.get(key);
  const inFlight =
    sending?.text !== undefined && sending.botId === bot?.id && sending.chatId === chatId
      ? sending.text
      : null;
  const typed = inFlight === null ? null : typedSince(inFlight, draft);
  const text = typed ?? draft;
  const replyTo = chatId ? files.draft(chatId).replyTo : undefined;
  const dictation = useDictation({
    draftKey: key,
    chatId,
    context,
    insert: (target, said) => {
      const next = dictatedInto(target, said);
      if (!next.held) edits.current++;
      drafts.set(target, next.draft);
      if (files.context && chatId && target === composerKey(chatId))
        files.text(chatId, drafts.get(target));
    },
  });
  useEffect(() => {
    if (chatId && files.context === context && !drafts.get(key)) {
      const saved = files.draft(chatId).text;
      if (saved) drafts.set(key, saved);
    }
  }, [chatId, context, files, key, files.context]);

  const setText = (value: string) => {
    const held = inFlight !== null && typed !== null;
    if (!held) edits.current++;
    const next = held ? draftWhileSending(inFlight, value) : value;
    drafts.set(key, next);
    if (files.context && chatId) files.text(chatId, next);
  };
  const ensureScope = useCallback(async (): Promise<FileScope> => {
    if (!bot || !context) throw new Error('Not ready yet.');
    if (chatId) return { chatId, botId: bot.id, context };
    const opened = await openDesk(bot.id);
    if (context !== state.attention?.context) throw new Error('Account session changed.');
    const pending = drafts.get(composerKey(bot.id));
    if (pending) drafts.set(composerKey(opened), pending);
    drafts.delete(composerKey(bot.id));
    return { chatId: opened, botId: bot.id, context };
  }, [bot, chatId, context, openDesk, state.attention?.context]);

  return { files, key, text, replyTo, edits, setText, dictation, ensureScope };
}
