import { useCallback, useMemo, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { retainLibrarySave, saveLibrary, fallbackState, sendRetry, type RetryModel } from '@/data';
import { copyText, messageLink, type EntryId } from '@/transcript';
import { useWorkspace } from '@/workspace-context';
import { useComposerFiles } from './use-composer-files';
import type { MessageTarget } from '../../../contracts/generated/api-types.generated.ts';
import { useToast } from '@/components';
import { retryEntries } from '@/models';
import { useOnceAction } from './use-once-action';

export type SaveMemoryTarget = { chatId: string; entryId: EntryId; text: string };

export function useMessageActions() {
  const ws = useWorkspace();
  const { bot, chat, chatId, refresh, state } = ws;
  const files = useComposerFiles(state.attention?.context ?? null);
  const toast = useToast();
  const navigate = useNavigate();
  const library = useOnceAction(retainLibrarySave),
    regenerate = useOnceAction(),
    edit = useOnceAction();
  const [memory, setMemory] = useState<SaveMemoryTarget | null>(null);

  const canWrite = !!chat && chat.access?.canSend !== false && chat.access?.mine !== false;
  const isBotOwner = bot?.access?.mine !== false;
  const inGroup = !!chat?.groupId;

  const failed = useCallback(
    (what: string, error: string, again: () => void) => {
      toast.show(`${what}. ${error}`, { label: 'Try again', run: again });
    },
    [toast],
  );

  const copy = useCallback(
    async (text: string, done = 'Copied') => {
      const ok = await copyText(text);
      toast.show(ok ? done : 'Couldn’t copy. Select the text and copy it yourself.');
      return ok;
    },
    [toast],
  );

  const copyLink = useCallback(
    async (receivedId: number | null) => {
      if (!bot || !chatId) return;
      await copy(messageLink(window.location.origin, bot.id, chatId, receivedId), 'Link copied');
    },
    [bot, chatId, copy],
  );

  const openPanel = useCallback(
    (panel: 'memory' | 'library') => {
      void navigate({ to: '.', search: (previous) => ({ ...previous, panel }) });
    },
    [navigate],
  );

  const saveToLibrary = useCallback(
    async (entryId: EntryId, text: string, name: string): Promise<void> => {
      if (!chatId) return;
      const result = await library.run(
        JSON.stringify([chatId, entryId, name, text]),
        (operationId) => saveLibrary(chatId, { entryId, text, name, operationId }),
      );
      if (!result) return;
      if (!result.ok && result.code === 'library_full')
        return toast.show(result.error, { label: 'Open Library', run: () => openPanel('library') });
      if (!result.ok)
        return failed(
          'Couldn’t save to the Library',
          result.error,
          () => void saveToLibrary(entryId, text, name),
        );
      toast.show(`Saved ${result.value.name} to the Library`, {
        label: 'Open',
        run: () => openPanel('library'),
      });
    },
    [chatId, library, failed, toast, openPanel],
  );

  const saveImageToLibrary = useCallback(
    async (entryId: EntryId, url: string, signature: string): Promise<void> => {
      if (!chatId) return;
      const result = await library.run(
        JSON.stringify([chatId, entryId, 'image', url, signature]),
        (operationId) => saveLibrary(chatId, { entryId, image: { url, signature }, operationId }),
      );
      if (!result) return;
      if (!result.ok)
        return failed(
          'Couldn’t save the picture to the Library',
          result.error,
          () => void saveImageToLibrary(entryId, url, signature),
        );
      toast.show(`Saved ${result.value.name} to the Library`, {
        label: 'Open',
        run: () => openPanel('library'),
      });
    },
    [chatId, library, failed, toast, openPanel],
  );

  const entries = useMemo(() => {
    const current = chat?.conversationModel?.effective;
    return retryEntries(
      state.models,
      current ? [{ provider: current.provider, id: current.model }] : [],
      fallbackState(state),
    );
  }, [state, chat?.conversationModel?.effective]);

  const run = useCallback(
    async (
      kind: 'regenerate' | 'edit',
      content: string | undefined,
      model: RetryModel | undefined,
    ): Promise<boolean> => {
      if (!chatId) return false;
      const once = kind === 'regenerate' ? regenerate : edit;
      const result = await once.run(
        `${chatId}:${kind}:${model ? `${model.provider}/${model.id}` : ''}:${content ?? ''}`,
        (actionId) =>
          sendRetry({
            target: { kind: 'chat', chatId },
            actionId,
            ...(kind === 'regenerate' ? { regenerate: true } : {}),
            ...(content !== undefined ? { content } : {}),
            ...(model ? { model, scope: 'once' as const } : {}),
          }),
      );
      if (!result) return false;
      if (!result.ok) {
        failed(
          kind === 'regenerate' ? 'Couldn’t regenerate' : 'Couldn’t send your edit',
          result.error,
          () => void run(kind, content, model),
        );
        await refresh().catch(() => {});
        return false;
      }
      await refresh().catch(() => {});
      return true;
    },
    [chatId, regenerate, edit, failed, refresh],
  );

  return {
    canWrite,
    isBotOwner,
    inGroup,
    botName: bot?.name ?? 'Your bot',
    copy,
    copyLink,
    saveToLibrary,
    saveImageToLibrary,
    openPanel,
    reply: (target: MessageTarget, text: string, role: 'user' | 'assistant') => {
      if (chatId && canWrite && !inGroup) files.quote(chatId, { target, text, role });
    },
    regenerate: (model?: RetryModel) => run('regenerate', undefined, model),
    sendEdit: (content: string) => run('edit', content, undefined),
    entries,
    memory,
    saveMemory: (target: { entryId: EntryId; text: string } | null) =>
      setMemory(target && chatId ? { ...target, chatId } : null),
    pending: { library: library.pending, regenerate: regenerate.pending, edit: edit.pending },
  };
}
export type MessageActionsApi = ReturnType<typeof useMessageActions>;
