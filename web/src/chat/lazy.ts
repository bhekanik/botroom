import { lazyView } from '@/lib';

export const { Component: Conversation, preload: loadConversation } = lazyView(() =>
  import('./Conversation').then((module) => module.Conversation),
);
export const preloadChatParts = () =>
  import('./preload-parts').then((module) => module.preloadChatParts());
