import { useSearch } from '@tanstack/react-router';
import { TabsContent } from '@/components/ui/tabs';
import type { Bot } from '@/data';
import { PANEL_TABS, type PanelTab } from '@/routes';
import { DetailsTab } from './details/DetailsTab';
import { MemoryTab } from './memory/MemoryTab';
import { WorkTab } from './work/WorkTab';
import { LibraryTab } from './library/LibraryTab';
import { ComputerTab } from './computer/ComputerTab';
import { TrustTab } from './trust/TrustTab';

export function PanelPages({ bot, onTab }: { bot: Bot; onTab: (tab: PanelTab) => void }) {
  const linkedNote = useSearch({ strict: false, select: (search) => search.note });
  return (
    <>
      {PANEL_TABS.map((value) => (
        <TabsContent
          key={value}
          value={value}
          className="animate-fade-in scroll-quiet min-h-0 flex-1 overflow-y-auto px-4 pt-3.5 pb-6 text-base"
        >
          {value === 'details' && <DetailsTab bot={bot} onTab={onTab} />}
          {value === 'memory' && <MemoryTab bot={bot} linked={linkedNote} />}
          {value === 'work' && <WorkTab bot={bot} />}
          {value === 'library' && <LibraryTab bot={bot} />}
          {value === 'computer' && <ComputerTab bot={bot} />}
          {value === 'trust' && <TrustTab bot={bot} />}
        </TabsContent>
      ))}
    </>
  );
}
