import { onForBot, type UserSkill } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { Face } from '@/workspace-context';
import { Switch } from '@/components/ui/switch';
import { Disclosure, Group, Help, Row, destructiveButton, ghostButton } from '@/forms';

export function ExistingControls({
  skill,
  busy,
  onState,
  onChoose,
  onVersion,
}: {
  skill: UserSkill;
  busy: boolean;
  onState: (kind: 'enable' | 'disable' | 'archive') => void;
  onChoose: (bots: Record<string, boolean | null>, all?: boolean) => void;
  onVersion: (n: number) => void;
}) {
  const { state } = useWorkspace();
  const active = skill.state === 'active';
  return (
    <>
      <Group title="Use it">
        <Row
          label="Use this skill"
          labelFor="skill-active"
          help={active ? 'Bots can load it.' : 'Off. Bots can’t load it.'}
        >
          <Switch
            id="skill-active"
            checked={active}
            disabled={busy}
            onCheckedChange={(next) => onState(next ? 'enable' : 'disable')}
          />
        </Row>
        <Row
          label="Every bot"
          labelFor="skill-all"
          help="Your bots that aren’t set below follow this."
        >
          <Switch
            id="skill-all"
            checked={skill.scope.all}
            disabled={busy}
            onCheckedChange={(next) => onChoose({}, next)}
          />
        </Row>
        {state.bots.map((bot) => {
          const on = onForBot(skill.scope, bot.id);
          return (
            <Row
              key={bot.id}
              labelFor={`skill-bot-${bot.id}`}
              label={
                <span className="flex items-center gap-2">
                  <Face botId={bot.id} size={22} paused decorative />
                  <span className="truncate">{bot.name}</span>
                </span>
              }
            >
              <Switch
                id={`skill-bot-${bot.id}`}
                checked={on}
                disabled={busy}
                aria-label={`${on ? 'Turn off' : 'Turn on'} ${skill.name} for ${bot.name}`}
                onCheckedChange={(next) =>
                  onChoose({ [bot.id]: next === skill.scope.all ? null : next })
                }
              />
            </Row>
          );
        })}
      </Group>
      <Help>
        Only your own requests load your skills. Other people on a shared bot can’t load them.
      </Help>
      <Disclosure summary={`Versions (${skill.versions.length})`}>
        <div className="flex flex-col divide-y divide-border/70 overflow-hidden rounded-[14px] bg-muted/55 dark:bg-muted/60">
          {skill.versions.map((v) => (
            <div key={v.n} className="flex min-h-11 items-center gap-3 px-4 py-2 text-sm">
              <span className="flex-1">
                Version {v.n}{' '}
                <span className="text-muted-foreground">
                  · {v.source} ·{' '}
                  {v.created
                    ? new Date(v.created).toLocaleString(undefined, {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })
                    : ''}
                </span>
              </span>
              {v.n === skill.version ? (
                <span className="text-muted-foreground">Current</span>
              ) : (
                <button
                  type="button"
                  className={ghostButton}
                  disabled={busy}
                  onClick={() => onVersion(v.n)}
                >
                  Restore
                </button>
              )}
            </div>
          ))}
        </div>
      </Disclosure>
      <Disclosure summary="History">
        <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
          {skill.audit.map((a) => (
            <li key={a.id}>
              {a.action} · revision {a.revision} ·{' '}
              {a.created
                ? new Date(a.created).toLocaleString(undefined, {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })
                : ''}
            </li>
          ))}
        </ul>
      </Disclosure>
      <div className="flex items-center gap-2">
        <button
          type="button"
          className={destructiveButton}
          disabled={busy}
          onClick={() => onState('archive')}
        >
          Delete skill
        </button>
        <span className="text-sm text-muted-foreground">You can restore it later.</span>
      </div>
    </>
  );
}
