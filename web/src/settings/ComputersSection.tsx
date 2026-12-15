import { useMemo, useState } from 'react';
import { MoreHorizontal, Plus } from 'lucide-react';
import {
  hasAvailableComputerHost,
  releaseBotComputer,
  revokeComputer,
  GENERAL_EXECUTION,
  capabilitySummary,
  platformWords,
  readyCapabilities,
  settingsState,
  type SettingsCloud as Cloud,
  type WorkerDetail,
} from '@/data';
import { useWorkspace } from '@/workspace-context';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { AccessRow, ToolsRow, workerAccess, ACCESS_COPY } from '@/trust';
import { AddComputer } from './AddComputer';
import { PrivateNetworkGroup } from './PrivateNetworkGroup';
import { boundaryLines } from './containment';
import {
  CopyButton,
  Disclosure,
  FaceStack,
  Group,
  Help,
  InlineError,
  Mono,
  Row,
  SectionTitle,
  StatusDot,
  groupAction,
  quietButton,
  ConfirmDialog,
} from '@/forms';
import { useAction } from '@/forms';

export function ComputersSection() {
  const { state } = useWorkspace();
  const data = useMemo(() => settingsState(state), [state]);
  const [adding, setAdding] = useState(false);
  if (adding) return <AddComputer onDone={() => setAdding(false)} />;
  return (
    <div className="flex flex-col gap-7">
      <SectionTitle>Computers</SectionTitle>
      <YourComputers workers={data.workers} onAdd={() => setAdding(true)} />
      <Group title="Terminal">
        <Row
          label="Install the Botroom CLI"
          help="Run the copied command in Terminal with Node.js 24 or later. This installs the CLI and its guide without giving bots access to this computer."
        >
          <CopyButton
            label="Copy CLI install command"
            value={`curl -fsSL ${window.location.origin}/install/cli.sh | sh`}
            className="size-8"
          />
        </Row>
      </Group>
      <BotComputers cloud={data.cloud} />
      <PrivateNetworkGroup />
      <CodingAgents workers={data.workers} onAdd={() => setAdding(true)} />
    </div>
  );
}

function statusOf(worker: WorkerDetail): { words: string; tone: 'online' | 'offline' | 'off' } {
  if (worker.revoked) return { words: 'Revoked', tone: 'off' };
  return worker.online
    ? { words: 'Online', tone: 'online' }
    : { words: 'Offline', tone: 'offline' };
}

function YourComputers({ workers, onAdd }: { workers: WorkerDetail[]; onAdd: () => void }) {
  const { state, refresh } = useWorkspace();
  const action = useAction();
  const [revoking, setRevoking] = useState<WorkerDetail | null>(null);
  const sorted = [...workers].sort((a, b) => Number(a.revoked) - Number(b.revoked));
  const revoke = (worker: WorkerDetail) =>
    action.run(`revoke:${worker.id}`, async () => {
      await revokeComputer(worker.id);
      await refresh();
    });
  return (
    <div className="flex flex-col gap-2">
      <Group
        title="Your computers"
        action={
          <button type="button" onClick={onAdd} className={groupAction}>
            <Plus aria-hidden className="size-3.5" strokeWidth={2} />
            Add a computer
          </button>
        }
      >
        {sorted.length ? (
          sorted.map((worker) => {
            const status = statusOf(worker);
            const general = workerAccess(worker);
            const ready = [
              ...readyCapabilities(worker.capabilities, worker.inventory.capabilities),
              ...(general.level !== 'off' && general.enabledLocally ? [GENERAL_EXECUTION] : []),
            ];
            const allBots = worker.botIds.includes('*');
            const botIds = worker.botIds.filter((id) => state.bots.some((b) => b.id === id));
            const boundary = boundaryLines(worker);
            return (
              <div
                key={worker.id}
                data-computer-row
                className={worker.revoked ? 'opacity-60' : undefined}
              >
                <div className="flex items-start gap-3 px-4 py-3">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate text-base font-medium">
                        {worker.name || 'Unnamed computer'}
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5 text-sm text-muted-foreground">
                        <StatusDot tone={status.tone} />
                        {status.words}
                      </span>
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {[
                        platformWords(worker.inventory.platform) ?? 'Waiting for details',
                        worker.activeJobs
                          ? `${worker.activeJobs} running ${worker.activeJobs === 1 ? 'task' : 'tasks'}`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {worker.revoked
                        ? 'No access'
                        : ready.length
                          ? capabilitySummary(ready).join(' · ')
                          : 'Nothing ready yet'}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {allBots ? (
                      <span className="text-sm text-muted-foreground">All bots</span>
                    ) : botIds.length ? (
                      <FaceStack botIds={botIds} />
                    ) : null}
                    {!worker.revoked && (
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <button
                              type="button"
                              aria-label={`More for ${worker.name}`}
                              className="flex size-8 items-center justify-center rounded-[8px] text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground aria-expanded:bg-accent"
                            >
                              <MoreHorizontal className="size-4" strokeWidth={1.75} />
                            </button>
                          }
                        />
                        <DropdownMenuContent align="end" className="w-52">
                          <DropdownMenuItem
                            variant="destructive"
                            onClick={() => setRevoking(worker)}
                          >
                            Revoke…
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </div>
                </div>
                {!worker.revoked && <AccessRow worker={worker} />}
                {boundary && (
                  <p data-bot-computer-boundary className="px-5 pb-3 text-sm text-muted-foreground">
                    {boundary.join(' ')}
                  </p>
                )}
                {!worker.revoked && <ToolsRow worker={worker} />}
              </div>
            );
          })
        ) : (
          <Row
            label="No computers yet"
            help="Add one so bots can work with your folders, tools, Codex or Claude Code."
          />
        )}
      </Group>
      <InlineError message={action.error} />
      <Help>{ACCESS_COPY.onlyYours}</Help>
      {sorted.length > 0 && (
        <Disclosure>
          <Mono>
            {sorted
              .map(
                (w) =>
                  `${w.name} (${w.id})\n  granted: ${w.capabilities.join(', ') || 'none'}\n  offered: ${w.inventory.capabilities.join(', ') || 'none'}\n  bots: ${w.botIds.join(', ') || 'none'}`,
              )
              .join('\n\n')}
          </Mono>
        </Disclosure>
      )}
      <ConfirmDialog
        open={!!revoking}
        onOpenChange={(open) => {
          if (!open) setRevoking(null);
        }}
        title={`Revoke ${revoking?.name || 'this computer'}?`}
        description="Its bots lose access immediately and its running tasks are cancelled. Anything those tasks already started outside Botroom may still need a look. To use it again, add it with a new code."
        confirmLabel="Revoke access"
        onConfirm={() => {
          const worker = revoking;
          setRevoking(null);
          if (worker) void revoke(worker);
        }}
      />
    </div>
  );
}

const minutes = (ms: number | null) =>
  ms == null ? '—' : (ms / 60_000).toFixed(ms < 600_000 ? 1 : 0);

function humanComputerLabel(role: string, state: string): string {
  const roleLabel =
    role === 'bot'
      ? 'Bot computer'
      : role.replaceAll('_', ' ').replace(/^\w/, (c) => c.toUpperCase());
  const stateLabel = state.replaceAll('_', ' ');
  return `${roleLabel} · ${stateLabel}`;
}

function BotComputers({ cloud }: { cloud: Cloud | null }) {
  const { state, chatId, bot, refresh } = useWorkspace();
  const action = useAction();
  const [stoppingJob, setStoppingJob] = useState<string | null>(null);
  if (!cloud?.enabled) {
    return (
      <Group title="Bot computers">
        <Row
          label="Off"
          help="Bots get their own computers once the server turns them on, with a usage budget."
        />
      </Group>
    );
  }
  const pausable = cloud.jobs.filter((job) => !job.owner && job.state === 'leased');
  const activeBotName = chatId
    ? (bot?.name ??
      state.bots.find((item) => state.chats.some((c) => c.id === chatId && c.botId === item.id))
        ?.name)
    : null;
  const pause = (jobId: string) =>
    action.run(`pause:${jobId}`, async () => {
      if (!chatId) throw new Error('Open the bot’s conversation to stop this computer task.');
      await releaseBotComputer(chatId, { jobId, status: 'cancelled' });
      await refresh();
    });
  const hasHost = hasAvailableComputerHost(state.workers, cloud);
  return (
    <div className="flex flex-col gap-2">
      <Group title="Bot computers">
        <Row
          label="Usage"
          help={
            !hasHost
              ? 'Enabled in server config, waiting for a bot-computer host to come online.'
              : cloud.persistent
                ? `${minutes(cloud.budget.usedMs)} minutes used`
                : `${minutes(cloud.budget.usedMs)} of ${minutes(cloud.budget.limitMs)} minutes used`
          }
        >
          <span className="text-sm text-muted-foreground">
            {hasHost ? 'On' : 'Waiting for host'}
          </span>
        </Row>
        {cloud.computers.map((computer) => (
          <Row
            key={computer.id}
            label={
              <span className="flex items-center gap-2">
                <StatusDot
                  tone={
                    computer.state === 'running' ? 'online' : computer.problem ? 'attention' : 'off'
                  }
                />
                {humanComputerLabel(computer.role, computer.state)}
              </span>
            }
            help={
              [
                computer.problem,
                computer.lease?.persistent
                  ? 'In use'
                  : computer.lease?.deadline
                    ? `In use until ${new Date(computer.lease.deadline).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                    : null,
              ]
                .filter(Boolean)
                .join(' · ') || undefined
            }
          />
        ))}
        {pausable.map((job) => (
          <Row
            key={job.id}
            label={
              activeBotName ? `${activeBotName} is using a computer` : 'A bot is using a computer'
            }
            help={
              !chatId
                ? 'Open that bot’s conversation and its Computer tab to stop or take over.'
                : undefined
            }
          >
            {chatId ? (
              <button
                type="button"
                className={quietButton}
                disabled={!!action.pending}
                onClick={() => setStoppingJob(job.id)}
              >
                {action.pending === `pause:${job.id}` ? 'Stopping…' : 'Stop task'}
              </button>
            ) : null}
          </Row>
        ))}
      </Group>
      <ConfirmDialog
        open={!!stoppingJob}
        onOpenChange={(open) => {
          if (!open) setStoppingJob(null);
        }}
        title={
          activeBotName ? `Stop ${activeBotName}’s computer task?` : 'Stop this computer task?'
        }
        description="This cancels the running computer task and pauses the computer. Its files stay on the computer."
        confirmLabel="Stop task"
        cancelLabel="Keep running"
        onConfirm={() => {
          const id = stoppingJob;
          setStoppingJob(null);
          if (id) void pause(id);
        }}
      />
      <InlineError message={action.error} />
      {cloud.notice && <Help>{cloud.notice}</Help>}
    </div>
  );
}

const ENGINES = [
  { id: 'codex', name: 'Codex' },
  { id: 'claude', name: 'Claude Code' },
] as const;

function agentReadiness(workers: WorkerDetail[]) {
  return workers
    .filter((w) => !w.revoked)
    .flatMap((w) =>
      ENGINES.filter(
        (engine) =>
          w.capabilities.includes(`engine:${engine.id}`) &&
          w.inventory.capabilities.includes(`engine:${engine.id}`),
      ).map((engine) => ({
        key: `${w.id}:${engine.id}`,
        engine: engine.name,
        computer: w.name,
        status: !w.online
          ? 'Offline'
          : w.capabilities.includes(`auth:${engine.id}`) &&
              w.inventory.capabilities.includes(`auth:${engine.id}`)
            ? 'Signed in'
            : 'Needs sign-in',
      })),
    );
}

function CodingAgents({ workers, onAdd }: { workers: WorkerDetail[]; onAdd: () => void }) {
  const rows = agentReadiness(workers);
  return (
    <div className="flex flex-col gap-2">
      <Group title="Coding agents on your computers">
        {rows.length ? (
          rows.map((row) => (
            <Row key={row.key} label={`${row.engine} on ${row.computer}`}>
              <span className="flex items-center gap-2 text-sm text-muted-foreground">
                <StatusDot
                  tone={
                    row.status === 'Signed in'
                      ? 'online'
                      : row.status === 'Offline'
                        ? 'offline'
                        : 'attention'
                  }
                />
                {row.status}
              </span>
            </Row>
          ))
        ) : (
          <Row label="None yet" help="Add a computer that has Codex or Claude Code installed.">
            <button type="button" className={quietButton} onClick={onAdd}>
              Add a computer
            </button>
          </Row>
        )}
      </Group>
      <Help>
        Sign in on that computer itself, for example with{' '}
        <code className="font-mono text-xs">claude auth login</code>. Credentials stay there.
      </Help>
    </div>
  );
}
