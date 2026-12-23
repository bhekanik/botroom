import { onForBot, type UserSkill } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { Face } from '@/workspace-context';
import { Switch } from '@/components/ui/switch';
import { Disclosure, Group, Help, Row } from '@/forms';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Item } from '@/components/ui/item';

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
        <Card variant="muted" size="list">
          {skill.versions.map((v) => (
            <Item key={v.n} className="px-4 py-2 text-sm">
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
                <Button variant="ghost" disabled={busy} onClick={() => onVersion(v.n)}>
                  Restore
                </Button>
              )}
            </Item>
          ))}
        </Card>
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
        <Button variant="destructive" disabled={busy} onClick={() => onState('archive')}>
          Delete skill
        </Button>
        <span className="text-sm text-muted-foreground">You can restore it later.</span>
      </div>
    </>
  );
}
