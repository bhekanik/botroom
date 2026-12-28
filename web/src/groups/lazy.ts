import { lazyView } from '@/lib';

export const { Component: GroupView, preload: loadGroupView } = lazyView(() =>
  import('./GroupView').then((module) => module.GroupView),
);
export const { Component: GroupPanelSlot } = lazyView(() =>
  import('./GroupView').then((module) => module.GroupPanelSlot),
);
export const { Component: NewGroup, preload: loadNewGroup } = lazyView(() =>
  import('./NewGroup').then((module) => module.NewGroup),
);
