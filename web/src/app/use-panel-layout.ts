import type { WorkspaceState } from '@/data';
import { isPanelTab, PANEL_DEFAULT, usePanelWidth, type WorkspaceSearch } from '@/routes';
import { useShortcut } from '@/shortcuts';
import { setSidebarCollapsed, useWorkspaceLayout } from '@/workspace-context';
import type { WorkspaceRoute } from './workspace-route';

export function usePanelLayout({
  state,
  route: { routeBot, groupId },
  panel,
  narrow,
}: {
  state: WorkspaceState | undefined;
  route: WorkspaceRoute;
  panel: WorkspaceSearch['panel'];
  narrow: boolean;
}) {
  const botPanelOpen =
    !!routeBot && !!state?.bots.some((b) => b.id === routeBot) && isPanelTab(panel);
  const groupPanelOpen =
    !!groupId &&
    groupId !== 'new' &&
    panel === 'group' &&
    !!state?.groups.some((g) => g.id === groupId);
  const [savedPanelWidth] = usePanelWidth();
  const layout = useWorkspaceLayout({
    panelOpen: !narrow && (botPanelOpen || groupPanelOpen),
    panelWidth: groupPanelOpen ? PANEL_DEFAULT : savedPanelWidth,
  });
  useShortcut(
    'sidebar',
    () => {
      if (!layout.held) setSidebarCollapsed(!layout.rail);
    },
    !narrow,
  );
  return layout;
}
