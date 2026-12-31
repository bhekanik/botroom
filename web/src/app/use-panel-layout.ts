import type { WorkspaceState } from '@/data';
import { isPanelTab, PANEL_DEFAULT, usePanelWidth, type WorkspaceSearch } from '@/routes';
import { useShortcut } from '@/shortcuts';
import { setSidebarCollapsed, useWorkspaceLayout } from '@/workspace-context';
import { prefersReducedMotion } from '@/decision-cards';
import { usePanelMotion } from './use-panel-motion';
import type { WorkspaceRoute } from './workspace-route';

export function usePanelLayout({
  state,
  route: { routeBot, groupId },
  panel,
  narrow,
  panelSheet,
}: {
  state: WorkspaceState | undefined;
  route: WorkspaceRoute;
  panel: WorkspaceSearch['panel'];
  narrow: boolean;
  panelSheet: boolean;
}) {
  const botPanelOpen =
    !!routeBot && !!state?.bots.some((b) => b.id === routeBot) && isPanelTab(panel);
  const groupPanelOpen =
    !!groupId &&
    groupId !== 'new' &&
    panel === 'group' &&
    !!state?.groups.some((g) => g.id === groupId);
  const [savedPanelWidth] = usePanelWidth();
  const panelOpen = !panelSheet && (botPanelOpen || groupPanelOpen);
  const motion = usePanelMotion(panelOpen, panelSheet ? null : (groupId ?? routeBot));
  const layout = useWorkspaceLayout({
    panelOpen: panelOpen || (motion.closing && prefersReducedMotion()),
    panelWidth: groupId ? PANEL_DEFAULT : savedPanelWidth,
  });
  useShortcut(
    'sidebar',
    () => {
      if (!layout.held) setSidebarCollapsed(!layout.rail);
    },
    !narrow,
  );
  return { ...layout, motion };
}
