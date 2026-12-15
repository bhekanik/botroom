import { useOpenPanelAt } from '@/panel';

export function ManageSchedules() {
  const openAt = useOpenPanelAt();
  return (
    <button
      type="button"
      onClick={() => openAt('work', 'schedules')}
      className="h-8 rounded-[8px] px-2 text-sm font-medium text-foreground underline-offset-4 transition-colors duration-[120ms] hover:bg-accent hover:underline"
    >
      Manage in Schedules
    </button>
  );
}
