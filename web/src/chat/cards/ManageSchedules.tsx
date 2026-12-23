import { useOpenPanelAt } from '@/panel';
import { Button } from '@/components/ui/button';

export function ManageSchedules() {
  const openAt = useOpenPanelAt();
  return (
    <Button
      onClick={() => openAt('work', 'schedules')}
      variant="ghost"
      className="px-2 text-foreground underline-offset-4 hover:underline"
    >
      Manage in Schedules
    </Button>
  );
}
