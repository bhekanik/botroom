import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { ScrollText, Trash2 } from 'lucide-react';
import type { Bot } from '@/data';
import type { PanelTab } from '@/routes';
import { ownsBot } from '@/sharing';
import { useWorkspace } from '@/workspace-context';
import { AboutSection } from './AboutSection';
import { BotVoiceSheet } from './BotVoiceSheet';
import { DeleteBotDialog } from './DeleteBotDialog';
import { HeartbeatSection } from './HeartbeatSection';
import { InstructionsSheet } from './InstructionsSheet';
import { PanelOverviewStrip } from './PanelOverviewStrip';
import { RoutineScriptsSheet } from './RoutineScriptsSheet';
import { SkillsSheet } from './SkillsSheet';

type Sheet = 'instructions' | 'skills' | 'routine-scripts' | 'voice' | null;

export function DetailsTab({ bot, onTab }: { bot: Bot; onTab?: (tab: PanelTab) => void }) {
  const { state } = useWorkspace();
  const navigate = useNavigate();
  const [sheet, setSheet] = useState<Sheet>(null);
  const [deleting, setDeleting] = useState(false);
  const close = (open: boolean) => {
    if (!open) setSheet(null);
  };
  const mine = ownsBot(state, bot);

  return (
    <div className="flex flex-col gap-4">
      <PanelOverviewStrip bot={bot} onTab={onTab} />

      <AboutSection
        bot={bot}
        onInstructions={() => setSheet('instructions')}
        onSkills={() => setSheet('skills')}
        onRoutineScripts={() => setSheet('routine-scripts')}
        onVoice={() => setSheet('voice')}
      />

      <HeartbeatSection bot={bot} mine={mine} />

      <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-3">
        <button
          type="button"
          onClick={() => void navigate({ to: '/logs', search: { bot: bot.id } })}
          className="-ml-2 inline-flex h-8 items-center gap-1.5 rounded-[8px] px-2 text-xs font-medium text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          <ScrollText aria-hidden className="size-3.5" strokeWidth={1.75} />
          Activity & logs
        </button>
        {mine && (
          <button
            type="button"
            onClick={() => setDeleting(true)}
            className="-mr-2 inline-flex h-8 items-center gap-1.5 rounded-[8px] px-2 text-xs font-medium text-muted-foreground transition-colors duration-[120ms] hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          >
            <Trash2 aria-hidden className="size-3.5" strokeWidth={1.75} />
            Delete this bot
          </button>
        )}
      </div>

      <InstructionsSheet bot={bot} open={sheet === 'instructions'} onOpenChange={close} />
      <SkillsSheet bot={bot} open={sheet === 'skills'} onOpenChange={close} />
      <RoutineScriptsSheet bot={bot} open={sheet === 'routine-scripts'} onOpenChange={close} />
      <BotVoiceSheet bot={bot} open={sheet === 'voice'} onOpenChange={close} />
      {mine && <DeleteBotDialog bot={bot} open={deleting} onOpenChange={setDeleting} />}
    </div>
  );
}
