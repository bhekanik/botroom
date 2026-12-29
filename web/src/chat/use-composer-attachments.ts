import { useEffect, useRef, useState, type ClipboardEvent, type RefObject } from 'react';
import { errorMessage, type ComposerFiles, type FileScope } from '@/data';
import { extractClipboardImages, shouldPreservePastedText } from './clipboard-images';
import { isMultiLine, pasteQuoted } from './quote-paste';

export function useComposerAttachments({
  context,
  botId,
  chatId,
  files,
  ensureScope,
  setProblem,
  setText,
  caret,
}: {
  context?: string | null;
  botId?: string | null;
  chatId: string | null;
  files: ComposerFiles;
  ensureScope: () => Promise<FileScope>;
  setProblem: (message: string) => void;
  setText: (value: string) => void;
  caret: RefObject<number | null>;
}) {
  const normalizedContext = context ?? null;
  const normalizedBotId = botId ?? null;
  const [preparingByKey, setPreparingByKey] = useState<Record<string, number>>({});
  const preparingByKeyRef = useRef<Record<string, number>>({});
  const targetKey = `${normalizedContext ?? ''}\0${normalizedBotId ?? ''}\0${chatId ?? ''}`;
  const activeTarget = useRef({
    context: normalizedContext,
    botId: normalizedBotId,
    chatId,
    mounted: true,
  });
  useEffect(() => {
    activeTarget.current = {
      context: normalizedContext,
      botId: normalizedBotId,
      chatId,
      mounted: true,
    };
    return () => {
      activeTarget.current.mounted = false;
    };
  }, [normalizedContext, normalizedBotId, chatId]);

  const attached = files.files(chatId);
  const uploading =
    (preparingByKey[targetKey] ?? 0) > 0 ||
    attached.some((file) => file.removing || file.status === 'uploading');

  const isBusy = () =>
    (preparingByKeyRef.current[targetKey] ?? 0) > 0 ||
    files.files(chatId).some((file) => file.removing || file.status === 'uploading');

  async function addFiles(list: File[]) {
    if (!list.length) return;
    const started = {
      context: normalizedContext,
      botId: normalizedBotId,
      chatId,
      key: targetKey,
    };
    const sameTarget = (scope: FileScope | null) =>
      activeTarget.current.mounted &&
      activeTarget.current.context === started.context &&
      activeTarget.current.botId === started.botId &&
      (activeTarget.current.chatId === started.chatId ||
        (scope !== null && activeTarget.current.chatId === scope.chatId));
    setProblem('');
    let scope: FileScope | null = null;
    let preparing = true;
    const adjustPreparing = (delta: 1 | -1) => {
      const next = Math.max(0, (preparingByKeyRef.current[started.key] ?? 0) + delta);
      if (next === 0) delete preparingByKeyRef.current[started.key];
      else preparingByKeyRef.current[started.key] = next;
      if (activeTarget.current.mounted) {
        setPreparingByKey((prev) => {
          const updated = { ...prev };
          if (next === 0) delete updated[started.key];
          else updated[started.key] = next;
          return updated;
        });
      }
    };
    adjustPreparing(1);
    const finishPreparing = () => {
      if (!preparing) return;
      preparing = false;
      adjustPreparing(-1);
    };
    try {
      scope = await ensureScope();
      const adding = files.add(scope, list);
      finishPreparing();
      await adding;
    } catch (error) {
      finishPreparing();
      if (sameTarget(scope)) setProblem(errorMessage(error));
    }
  }

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const extracted = extractClipboardImages(event.clipboardData);
    const pasted =
      event.clipboardData?.getData('text/plain') || event.clipboardData?.getData('text') || '';
    const preserveText = shouldPreservePastedText(pasted, extracted.sourceNames);
    if (extracted.images.length) {
      if (!preserveText) event.preventDefault();
      void addFiles(extracted.images);
      if (!preserveText) return;
    } else if (extracted.unsupportedCount > 0) {
      setProblem('Only PNG and JPEG photos can be pasted here.');
      if (!preserveText) {
        event.preventDefault();
        return;
      }
    }
    if (!isMultiLine(pasted)) return;
    event.preventDefault();
    const el = event.currentTarget;
    const next = pasteQuoted(el.value, el.selectionStart, el.selectionEnd, pasted);
    caret.current = next.caret;
    setText(next.value);
  };

  return { attached, uploading, isBusy, addFiles, onPaste };
}
