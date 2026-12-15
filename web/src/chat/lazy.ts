import { lazy } from 'react';

export const loadConversation = () =>
  import('./Conversation').then((module) => ({ default: module.Conversation }));
export const Conversation = lazy(loadConversation);
export const preloadChatParts = () =>
  import('./preload-parts').then((module) => module.preloadChatParts());
