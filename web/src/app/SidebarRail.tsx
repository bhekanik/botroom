import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { SHORTCUTS, ariaKeys, keyText } from '@/shortcuts';
import { RailTip } from '@/components';
import { setSidebarCollapsed } from '@/workspace-context';
import { Button } from '@/components/ui/button';

export function SidebarToggle({ rail }: { rail: boolean }) {
  const label = rail ? 'Expand sidebar' : 'Collapse sidebar';
  const keys = SHORTCUTS.sidebar.keys[0];
  const Icon = rail ? PanelLeftOpen : PanelLeftClose;
  return (
    <RailTip label={label} keys={keyText(keys)}>
      <Button
        aria-label={label}
        data-sidebar-toggle=""
        aria-keyshortcuts={ariaKeys(keys)}
        onClick={() => setSidebarCollapsed(!rail)}
        variant="sidebar"
        size={rail ? 'icon-xl' : 'icon-lg'}
        className="rounded-lg"
      >
        <Icon className="size-4" strokeWidth={1.75} />
      </Button>
    </RailTip>
  );
}
