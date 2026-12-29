import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '@/components';
import { haptic } from '@/lib';
import { copyText } from '@/transcript';

type CopyMessage = (text: string, notice?: string) => Promise<boolean>;

export function useMessageCopy() {
  const toast = useToast();
  return useCallback<CopyMessage>(
    async (text, notice) => {
      if (!(await copyText(text))) {
        toast.show('Couldn’t copy. Select the text and copy it yourself.');
        return false;
      }
      haptic('copy');
      if (notice) toast.show(notice);
      return true;
    },
    [toast],
  );
}

export function useCopyFeedback(text: string, copy: CopyMessage, notice?: string) {
  const attempt = useRef(0);
  const [receipt, setReceipt] = useState<{ text: string; id: number } | null>(null);
  if (receipt && receipt.text !== text) setReceipt(null);
  useEffect(
    () => () => {
      attempt.current++;
    },
    [text],
  );
  useEffect(() => {
    if (!receipt) return;
    const timeout = setTimeout(() => setReceipt(null), 1500);
    return () => clearTimeout(timeout);
  }, [receipt]);

  const onCopy = async () => {
    const id = ++attempt.current;
    const ok = await copy(text, notice);
    if (id === attempt.current) setReceipt(ok ? { text, id } : null);
  };
  return { copied: receipt?.text === text, onCopy };
}
