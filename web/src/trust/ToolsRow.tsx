import { useId } from 'react';
import {
  setComputerTools,
  undoComputerTools,
  conflictLine,
  isConflict,
  isNetworkFailure,
  undoFailure,
  type WorkerDetail,
} from '@/data';
import { useSettingsNavigation } from '@/routes';
import { useWorkspace } from '@/workspace-context';
import { useToast } from '@/components';
import { Switch } from '@/components/ui/switch';
import { InlineError } from '@/forms';
import { useAction } from '@/forms';
import { TOOLS_COPY } from './copy';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';

type Tools = NonNullable<WorkerDetail['tools']>;

export function ToolsRow({ worker }: { worker: WorkerDetail }) {
  const tools = worker.tools;
  if (!tools || !tools.offered.length) return null;
  return <ToolList worker={worker} tools={tools} />;
}

function ToolList({ worker, tools }: { worker: WorkerDetail; tools: Tools }) {
  const { refresh } = useWorkspace();
  const settings = useSettingsNavigation();
  const toast = useToast();
  const action = useAction();
  const detected = new Set(worker.inventory.capabilities);
  const enabled = new Set(tools.on);
  const undo = (id: number): void => {
    void undoComputerTools(worker.id, id).then(
      () => refresh(),
      (error) => {
        if (isNetworkFailure(error)) {
          toast.show(undoFailure(error), { label: 'Try again', run: () => undo(id) });
          return;
        }
        toast.show(undoFailure(error));
        void refresh();
      },
    );
  };
  const toggle = (tool: string, on: boolean) =>
    action.run(`tools:${worker.id}`, async () => {
      const next = on ? [...tools.on, tool] : tools.on.filter((t) => t !== tool);
      let response: Awaited<ReturnType<typeof setComputerTools>>;
      try {
        response = await setComputerTools(worker.id, {
          tools: next,
          expectedRevision: tools.revision,
        });
      } catch (error) {
        if (!isConflict(error)) throw error;
        await refresh();
        throw new Error(conflictLine(error) ?? 'Couldn’t change this tool.');
      }
      const id = response.changed ? response.id : undefined;
      await refresh();
      toast.show(
        TOOLS_COPY.changed(tool, on, worker.name || 'this computer'),
        id !== undefined ? { label: 'Undo', run: () => undo(id) } : undefined,
      );
    });
  return (
    <div data-tools-row className="flex flex-col gap-1 px-4 pb-3">
      <div className="flex flex-col gap-1 rounded-[10px] bg-background/40 px-3 py-2.5 dark:bg-background/25">
        <span className="text-sm font-medium">{TOOLS_COPY.rowLabel}</span>
        <span className="text-sm text-muted-foreground">
          {TOOLS_COPY.help.replace(' Settings → Tools lists every tool.', '')}{' '}
          <Button onClick={() => settings.open('tools')} variant="link" className="font-normal">
            Settings → Tools
          </Button>{' '}
          lists every tool.
        </span>
        <ul aria-label={`Tools on ${worker.name}`} className="mt-1 flex flex-col">
          {tools.offered.map((tool) => (
            <ToolSwitch
              key={tool}
              tool={tool}
              on={enabled.has(tool)}
              found={detected.has(`tool:${tool}`)}
              disabled={!!action.pending}
              onChange={(on) => void toggle(tool, on)}
              computer={worker.name}
            />
          ))}
        </ul>
      </div>
      <InlineError message={action.error} />
    </div>
  );
}

function ToolSwitch({
  tool,
  on,
  found,
  disabled,
  onChange,
  computer,
}: {
  tool: string;
  on: boolean;
  found: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
  computer: string;
}) {
  const id = useId();
  const help = TOOLS_COPY.describe(tool, found);
  return (
    <li className="flex min-h-11 items-center gap-3 py-1">
      <Label htmlFor={id} className="min-w-0 flex-1 flex-col items-stretch gap-0 font-normal">
        <span className="truncate font-mono text-sm">{tool}</span>
        {help && <span className="text-sm text-muted-foreground">{help}</span>}
      </Label>
      <Switch
        id={id}
        aria-label={`Let bots use ${tool} on ${computer}`}
        checked={on}
        disabled={disabled}
        onCheckedChange={onChange}
      />
    </li>
  );
}
