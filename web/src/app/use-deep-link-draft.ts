import { useEffect, useRef } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { composerKey, drafts } from '@/data';

export function useDeepLinkDraft({
  botId,
  chatId,
  draft,
}: {
  botId: string | null;
  chatId: string | null;
  draft: string | undefined;
}) {
  const navigate = useNavigate();
  const applied = useRef<string | null>(null);
  useEffect(() => {
    const trimmed = draft?.trim();
    if (!trimmed || !botId || !chatId) return;
    const signature = `${chatId}:${trimmed}`;
    if (applied.current === signature) return;
    applied.current = signature;
    drafts.set(composerKey(chatId), trimmed);
    void navigate({
      to: '/b/$botId/c/$chatId',
      params: { botId, chatId },
      search: (prev) => {
        const next = { ...prev };
        delete next.draft;
        return next;
      },
      replace: true,
    });
  }, [botId, chatId, draft, navigate]);
}
