import { lazy } from 'react';

export const loadGroupView = () =>
  import('./GroupView').then((module) => ({ default: module.GroupView }));
export const loadGroupPanel = () =>
  import('./GroupPanel').then((module) => ({ default: module.GroupPanelSlot }));
export const loadNewGroup = () =>
  import('./NewGroup').then((module) => ({ default: module.NewGroup }));
export const GroupView = lazy(loadGroupView);
export const GroupPanelSlot = lazy(loadGroupPanel);
export const NewGroup = lazy(loadNewGroup);
