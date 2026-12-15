import { cn } from '@/lib';
import { Switch } from '@/components/ui/switch';
import { Disclosure, Group, Help, InlineError, Row, fieldClass, quietButton } from '@/forms';
import { StepButtons } from './ComputerStepButtons';
import { HelpLink } from './HelpLink';
import type { Agent, ComputerThings } from './use-computer-choices';

const AGENTS: { id: Agent; label: string; install: string }[] = [
  { id: 'codex', label: 'Codex', install: 'https://developers.openai.com/codex/cli' },
  { id: 'claude', label: 'Claude Code', install: 'https://code.claude.com/docs/en/setup' },
];

export function ThingsStep({
  things: { folders, tools, agents, askFirst, custom },
  generated,
  invalid,
  thingsChosen,
  onChange,
  onBack,
  onNext,
}: {
  things: ComputerThings;
  generated: string[];
  invalid: string[];
  thingsChosen: boolean;
  onChange: (change: Partial<ComputerThings>) => void;
  onBack: () => void;
  onNext: () => void;
}) {
  return (
    <div className="flex flex-col gap-6">
      <Group title="What bots may use there">
        <Row
          label="Folders"
          labelFor="add-folders"
          help="Names for folders you set up on that computer, like “projects”."
        >
          <input
            id="add-folders"
            aria-label="Folders"
            value={folders}
            onChange={(e) => onChange({ folders: e.target.value })}
            placeholder="projects, notes"
            autoComplete="off"
            className={cn(fieldClass, 'w-56')}
          />
        </Row>
        {AGENTS.map((agent) => (
          <AgentRow
            key={agent.id}
            {...agent}
            agents={agents}
            onAgents={(next) => onChange({ agents: next })}
          />
        ))}
        <Row
          label="Ask me before agent actions"
          labelFor="add-ask"
          help="Codex and Claude Code check with you before they change things"
        >
          <Switch
            id="add-ask"
            checked={askFirst}
            disabled={!agents.length}
            onCheckedChange={(on) => onChange({ askFirst: on })}
          />
        </Row>
        <Row
          label="Other tools"
          labelFor="add-tools"
          help="Command names from that computer’s setup"
        >
          <input
            id="add-tools"
            aria-label="Other tools"
            value={tools}
            onChange={(e) => onChange({ tools: e.target.value })}
            placeholder="git, gh, curl"
            autoComplete="off"
            className={cn(fieldClass, 'w-56')}
          />
        </Row>
      </Group>
      {invalid.length > 0 && (
        <InlineError
          message={`Use letters, numbers, dots, dashes or underscores: ${invalid.join(', ')}`}
        />
      )}
      <Help>
        That computer only offers what its own setup allows. These names must match it, so nothing
        extra is granted.
      </Help>
      <Disclosure>
        <div className="grid gap-2">
          <label htmlFor="add-capabilities" className="text-sm text-muted-foreground">
            Exact capability allow-list, comma separated
          </label>
          <textarea
            id="add-capabilities"
            rows={3}
            value={custom ?? generated.join(', ')}
            onChange={(e) => onChange({ custom: e.target.value })}
            className={cn(fieldClass, 'h-auto py-2 font-mono text-xs')}
          />
          {custom !== null && (
            <button
              type="button"
              className={cn(quietButton, 'w-fit')}
              onClick={() => onChange({ custom: null })}
            >
              Use the choices above
            </button>
          )}
        </div>
      </Disclosure>
      <StepButtons
        onBack={onBack}
        onNext={onNext}
        disabled={!thingsChosen || invalid.length > 0}
        hint={!thingsChosen ? 'Choose at least one thing bots may use.' : undefined}
      />
    </div>
  );
}

function AgentRow({
  id,
  label,
  install,
  agents,
  onAgents,
}: {
  id: Agent;
  label: string;
  install: string;
  agents: Agent[];
  onAgents: (next: Agent[]) => void;
}) {
  return (
    <Row
      label={label}
      labelFor={`add-${id}`}
      help={
        <>
          If it’s installed and signed in there. <HelpLink href={install}>Install {label}</HelpLink>
        </>
      }
    >
      <Switch
        id={`add-${id}`}
        checked={agents.includes(id)}
        onCheckedChange={(on) =>
          onAgents(on ? [...agents, id] : agents.filter((agent) => agent !== id))
        }
      />
    </Row>
  );
}
