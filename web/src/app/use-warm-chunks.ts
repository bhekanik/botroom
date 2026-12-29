import { useEffect } from 'react';
import { loadConversation, preloadChatParts } from '@/chat';
import { loadGroupView, loadNewGroup } from '@/groups';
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
    const remaining = [...LOADS];
    let frame = 0;
    function warm() {
      if (!document.body.hasAttribute('data-panel-moving')) {
        const load = remaining.shift();
        if (load) void load().catch(() => {});
      }
      if (remaining.length) frame = requestAnimationFrame(warm);
    }
    const timer = setTimeout(warm, AFTER_MS);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  }, [ready]);
}
