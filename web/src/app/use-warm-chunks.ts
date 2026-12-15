import { useEffect } from 'react';
import { loadConversation, preloadChatParts } from '@/chat';
import { loadGroupPanel, loadGroupView, loadNewGroup } from '@/groups';
import { preloadModelList } from '@/models';
import { preloadPalette } from '@/palette';
import { preloadPanel } from '@/panel';
import { preloadVoice } from '@/voice';
import { loadHome } from '@/world';
import { newBotDialog } from './use-new-bot';

const AFTER_MS = 1500;
const LOADS = [
  preloadPanel,
  preloadPalette,
  loadHome,
  loadGroupView,
  loadGroupPanel,
  loadNewGroup,
  newBotDialog.preload,
  loadConversation,
  preloadChatParts,
  preloadModelList,
  preloadVoice,
];

export function useWarmChunks(ready: boolean) {
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => {
      for (const load of LOADS) void load().catch(() => {});
    }, AFTER_MS);
    return () => clearTimeout(timer);
  }, [ready]);
}
