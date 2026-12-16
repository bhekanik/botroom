import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Compass } from 'lucide-react';
import { continueSetup, type Bot } from '@/data';
import { ownsBot } from '@/sharing';
import { useWorkspace } from '@/workspace-context';
import { Group, Problem, Row, useBusyAction as useAction } from '@/forms';
import { Section } from '../rows';
import { panelSkillsQuery } from '../panel-prefetch';
import { FormerName } from './FormerName';
import { ModelRow } from './ModelRow';
import { voiceLabel } from './bot-voices';
import { routineScriptsQuery } from './routine-scripts-api';

function SkillsPreviewRow({ bot, onSkills }: { bot: Bot; onSkills: () => void }) {
  const { chatId } = useWorkspace();
  const skills = useQuery(panelSkillsQuery(bot.id, chatId));
  const enabled = skills.data?.skills.filter((s) => s.enabled) ?? null;
  const shown = enabled ? enabled.slice(0, 3) : [];
  const extra = enabled ? Math.max(0, enabled.length - shown.length) : 0;

  return (
    <button
      type="button"
      onClick={onSkills}
      className="flex min-h-11 w-full flex-col gap-2 px-3.5 py-2.5 text-left transition-colors duration-[120ms] hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none"
    >
      <span className="flex w-full items-center gap-3">
        <span className="min-w-0 flex-1 text-base">Skills</span>
        <span className="shrink-0 text-sm tabular text-muted-foreground">
          {enabled === null
            ? skills.isError
              ? 'Couldn’t load'
              : 'Loading…'
            : enabled.length === 0
              ? 'None'
              : `${enabled.length} enabled`}
        </span>
        <ChevronRight
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground"
          strokeWidth={1.75}
        />
      </span>
      {enabled && enabled.length > 0 && (
        <span className="flex flex-wrap items-center gap-1.5">
          {shown.map((skill) => (
            <span
              key={skill.id}
              data-skill-chip
              className="max-w-[180px] truncate rounded-md bg-background/75 px-2 py-0.5 text-xs text-foreground/85"
            >
              {skill.name}
            </span>
          ))}
          {extra > 0 && (
            <span className="rounded-md bg-background/75 px-2 py-0.5 text-xs tabular text-muted-foreground">
              +{extra}
            </span>
          )}
        </span>
      )}
    </button>
  );
}

function RoutineScriptsPreviewRow({
  bot,
  onRoutineScripts,
}: {
  bot: Bot;
  onRoutineScripts: () => void;
}) {
  const scripts = useQuery(routineScriptsQuery(bot.id));
  const list = scripts.data?.scripts ?? null;
  const shown = list ? list.slice(0, 3) : [];
  const extra = list ? Math.max(0, list.length - shown.length) : 0;

  return (
    <button
      type="button"
      onClick={onRoutineScripts}
      className="flex min-h-11 w-full flex-col gap-2 px-3.5 py-2.5 text-left transition-colors duration-[120ms] hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none"
    >
      <span className="flex w-full items-center gap-3">
        <span className="min-w-0 flex-1 text-base">Routine scripts</span>
        <span className="shrink-0 text-sm tabular text-muted-foreground">
          {list === null
            ? scripts.isError
              ? 'Couldn’t load'
              : 'Loading…'
            : list.length === 0
              ? 'None'
              : list.length === 1
                ? '1 script'
                : `${list.length} scripts`}
        </span>
        <ChevronRight
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground"
          strokeWidth={1.75}
        />
      </span>
      {list && list.length > 0 && (
        <span className="flex flex-wrap items-center gap-1.5">
          {shown.map((script) => (
            <span
              key={script.name}
              data-routine-script-chip
              className="max-w-[180px] truncate rounded-md bg-background/75 px-2 py-0.5 font-mono text-xs text-foreground/85"
            >
              {script.name}
            </span>
          ))}
          {extra > 0 && (
            <span className="rounded-md bg-background/75 px-2 py-0.5 text-xs tabular text-muted-foreground">
              +{extra}
            </span>
          )}
        </span>
      )}
    </button>
  );
}

function FinishSetupStrip({ bot }: { bot: Bot }) {
  const { state, chatId, refresh } = useWorkspace();
  const unfinished =
    state.onboarding?.botId === bot.id &&
    ['active', 'paused', 'available'].includes(state.onboarding.status) &&
    ownsBot(state, bot)
      ? state.onboarding
      : null;
  const action = useAction();
  const isStart = unfinished?.status === 'available';
  if (!unfinished || !chatId) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => void action.run(() => continueSetup(unfinished, chatId, refresh))}
        className="flex w-full items-center gap-2.5 border-t border-border/60 px-3.5 py-2.5 text-left transition-colors duration-[120ms] hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none"
      >
        <Compass aria-hidden className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-xs font-medium text-foreground">
            {isStart ? `Guide ${bot.name}’s role` : `Finish setting up ${bot.name}`}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {unfinished.status === 'paused'
              ? 'Setup is paused'
              : 'Optional quick questions about its job'}
          </span>
        </span>
        <span className="shrink-0 rounded-full bg-background/85 px-2.5 py-0.5 text-xs font-medium text-foreground">
          {isStart ? 'Start' : 'Resume'}
        </span>
      </button>
      {action.problem && (
        <div className="px-3.5 pb-2.5">
          <Problem>{action.problem}</Problem>
        </div>
      )}
    </>
  );
}

export function AboutSection({
  bot,
  onInstructions,
  onSkills,
  onRoutineScripts,
  onVoice,
}: {
  bot: Bot;
  onInstructions: () => void;
  onSkills: () => void;
  onRoutineScripts: () => void;
  onVoice: () => void;
}) {
  const instructions = bot.instructions?.trim() ?? '';

  return (
    <div className="flex flex-col gap-4">
      <div className="overflow-hidden rounded-[14px] bg-muted/55 dark:bg-muted/60">
        <button
          type="button"
          onClick={onInstructions}
          className="group flex w-full flex-col gap-1 px-3.5 py-3 text-left transition-colors duration-[120ms] hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none"
        >
          <span className="flex w-full items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">Instructions</span>
            <span className="text-xs text-muted-foreground transition-colors group-hover:text-foreground">
              {instructions ? 'Edit' : 'Add'}
            </span>
          </span>
          <span
            className={
              instructions
                ? 'line-clamp-3 text-sm leading-5 text-foreground/95'
                : 'text-sm text-muted-foreground'
            }
          >
            {instructions || `Describe what ${bot.name} handles and how it should respond.`}
          </span>
        </button>
        <FinishSetupStrip bot={bot} />
      </div>

      <Section title="Configuration">
        <Group>
          {bot.formerNames.map((name) => (
            <FormerName key={name} bot={bot} name={name} />
          ))}
          <ModelRow bot={bot} />
          <Row label="Voice" onClick={onVoice}>
            <span className="truncate text-sm text-muted-foreground">{voiceLabel(bot.voice)}</span>
            <ChevronRight
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground"
              strokeWidth={1.75}
            />
          </Row>
          <SkillsPreviewRow bot={bot} onSkills={onSkills} />
          <RoutineScriptsPreviewRow bot={bot} onRoutineScripts={onRoutineScripts} />
        </Group>
      </Section>
    </div>
  );
}
