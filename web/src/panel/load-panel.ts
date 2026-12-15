export const preloadPanel = () =>
  import('./BotPanelView').then((module) => ({ default: module.BotPanelView }));
