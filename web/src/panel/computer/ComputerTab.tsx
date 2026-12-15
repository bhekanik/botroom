import { useState } from 'react';
import { ChevronRight, Monitor } from 'lucide-react';
import { cn } from '@/lib';
import { z } from '@/lib/zod-config';
import {
  cancelJob,
  stopBotComputer,
  age,
  hasAvailableComputerHost,
  panelSnapshot,
  TERMINAL_JOB,
  type Bot,
  type Artifact,
  type JobDetail,
  type JobEvent,
} from '@/data';
import { noEligibleComputer, noEligibleComputerText, waitingText } from '@/transcript';
import { Button } from '@/components/ui/button';
import { useSettingsNavigation } from '@/routes';
import { useWorkspace } from '@/workspace-context';
import { ownsBot } from '@/sharing';
import { Confirm } from '../Confirm';
import { EndingNote } from '../EndingNote';
import { isReasonCode } from '../../../../contracts/display/failure-reasons.ts';
import { Disclosure, Group, Mono, Problem } from '@/forms';
import { Section, TextAction } from '../rows';
import { ComputerStateRow } from '../details/ComputerRows';
import { CloudComputer } from './CloudComputer';
import { ComputerDetails } from './ComputerDetails';
import { useJobEvents } from './job-events';
import { RecentActions } from './RecentActions';
import { FreshSessionDialog, RunJobSheet } from './RunJobSheet';

const STATUS: Record<string, string> = {
  queued: 'Queued',
  placed: 'Starting',
  running: 'Running',
  waiting_approval: 'Needs your approval',
  waiting_worker: 'Waiting for a computer',
  waiting_resource: 'Waiting for a free slot',
  waiting_dependency: 'Waiting on another task',
  completed: 'Finished',
  failed: 'Failed',
  cancelled: 'Cancelled',
  needs_review: 'Needs review',
};
const statusWord = (status: string) => STATUS[status] ?? status.replaceAll('_', ' ');
const jobLabel = (job: JobDetail) =>
  job.input.engine
    ? `${job.input.engine[0]!.toUpperCase()}${job.input.engine.slice(1)} session`
    : job.input.command || (job.input.action ? `File ${job.input.action}` : 'Computer task');
function jobDetail(job: JobDetail, artifacts: Artifact[]): string {
  const files = artifacts
    .filter((a) => a.jobId === job.id)
    .map((a) => a.name)
    .filter(Boolean);
  if (files.length) return files.join(', ');
  const line = (value: string | null | undefined) =>
    value
      ?.split('\n')
      .map((part) => part.trim())
      .find(Boolean) ?? '';
  return line(job.result?.output) || line(job.input.prompt);
}

export function ComputerTab({ bot }: { bot: Bot }) {
  const { loadingChat } = useWorkspace();
  if (loadingChat)
    return (
      <p role="status" className="px-1 text-sm text-muted-foreground">
        Loading computer…
      </p>
    );
  return <ComputerTabBody bot={bot} />;
}

function BotComputerHostControls({ bot }: { bot: Bot }) {
  const { state, refresh } = useWorkspace();
  const [stopping, setStopping] = useState(false);
  const botComputer = panelSnapshot(state).botComputers.get(bot.id);
  const mine = ownsBot(state, bot);
  if (!botComputer && !mine) return null;
  return (
    <>
      <Group>
        {botComputer && (
          <ComputerStateRow bot={bot} computer={botComputer} onStop={() => setStopping(true)} />
        )}
        {mine && <ComputerDetails key={bot.id} bot={bot} />}
      </Group>
      {botComputer && (
        <Confirm
          open={stopping}
          onOpenChange={setStopping}
          title={`Stop ${bot.name}’s computer?`}
          confirmLabel="Stop"
          description={
            botComputer.controlledBy === 'bot'
              ? `${bot.name} is using it right now; that task stops. Its files, browser and tools are kept for next time.`
              : 'Its files, browser and tools are kept for next time.'
          }
          onConfirm={async () => {
            try {
              await stopBotComputer(bot.id);
            } finally {
              await refresh();
            }
          }}
        />
      )}
    </>
  );
}

function ComputerIdleNotice({ bot }: { bot: Bot }) {
  const settings = useSettingsNavigation();
  return (
    <div className="flex flex-col items-center gap-2 rounded-[14px] bg-muted/55 px-4 py-7 text-center dark:bg-muted/60">
      <Monitor aria-hidden className="size-5 text-muted-foreground" strokeWidth={1.6} />
      <p className="text-sm font-medium">{bot.name} isn’t using a computer</p>
      <p className="text-xs text-muted-foreground">
        Pair a computer or set up cloud computers in{' '}
        <button
          type="button"
          onClick={() => settings.open('computers')}
          className="underline underline-offset-2 hover:text-foreground"
        >
          Settings → Computers
        </button>
        .
      </p>
    </div>
  );
}

function CloudComputerSection({
  bot,
  chatId,
  cloud,
}: {
  bot: Bot;
  chatId: string | null;
  cloud: NonNullable<ReturnType<typeof panelSnapshot>['cloud']>;
}) {
  const { state } = useWorkspace();
  return (
    <>
      {chatId ? (
        <CloudComputer bot={bot} chatId={chatId} cloud={cloud} />
      ) : (
        <p className="px-1 text-xs text-muted-foreground">
          Talk to {bot.name} first to use its cloud computer.
        </p>
      )}
      <BotComputerHostControls bot={bot} />
      {ownsBot(state, bot) && <RecentActions key={`${bot.id}-actions`} bot={bot} />}
    </>
  );
}

const POLICY_REVIEW_UUID = /^Policy review [0-9a-f-]{8,} required before dispatch\.?$/i;

function cleanJobReason(reason: string): string {
  if (POLICY_REVIEW_UUID.test(reason.trim())) {
    return 'Waiting for your approval before running.';
  }
  return reason;
}

function ComputerTabBody({ bot }: { bot: Bot }) {
  const { state, chatId } = useWorkspace();
  const [run, setRun] = useState(false);
  const [fresh, setFresh] = useState(false);
  const snapshot = panelSnapshot(state);
  const jobs = chatId ? snapshot.jobs.filter((j) => j.chatId === chatId) : [];
  const active = jobs.filter((j) => !TERMINAL_JOB.includes(j.status));
  const recent = jobs.filter((j) => TERMINAL_JOB.includes(j.status)).slice(0, 10);
  const hasOnlineHost = hasAvailableComputerHost(state.workers, snapshot.cloud);
  const cloud = snapshot.cloud?.enabled && hasOnlineHost ? snapshot.cloud : null;
  const idle = !active.length && !recent.length && !cloud;

  return (
    <div className="flex flex-col gap-4">
      {idle && <ComputerIdleNotice bot={bot} />}
      {cloud && <CloudComputerSection bot={bot} chatId={chatId} cloud={cloud} />}
      {active.map((job) => (
        <ActiveJob key={job.id} job={job} />
      ))}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => setRun(true)}>
          Run on a computer…
        </Button>
        {chatId ? (
          <Button size="sm" variant="ghost" onClick={() => setFresh(true)}>
            Start a clean session…
          </Button>
        ) : (
          <span className="self-center text-xs text-muted-foreground">
            Talk to {bot.name} first to start a clean session.
          </span>
        )}
      </div>
      {recent.length > 0 && (
        <Section title="Recent jobs">
          <Group>
            {recent.map((job) => (
              <RecentJob key={job.id} job={job} detail={jobDetail(job, snapshot.artifacts)} />
            ))}
          </Group>
        </Section>
      )}
      <RunJobSheet bot={bot} open={run} onOpenChange={setRun} />
      {chatId && <FreshSessionDialog chatId={chatId} open={fresh} onOpenChange={setFresh} />}
    </div>
  );
}

const ProgressPayload = z
  .looseObject({
    message: z.string().optional(),
    text: z.string().optional(),
    status: z.string().optional(),
    delta: z.string().optional(),
  })
  .catch({});
function eventLine(event: JobEvent): string {
  const p = ProgressPayload.parse(event.payload ?? {});
  const said = p.message || p.text || p.status || p.delta;
  const kind = event.kind.replaceAll('_', ' ');
  return said
    ? `${kind[0]!.toUpperCase()}${kind.slice(1)}: ${said.slice(0, 160)}`
    : `${kind[0]!.toUpperCase()}${kind.slice(1)}`;
}

function ActiveJobNotice({
  job,
  waitingApproval,
  needsComputerSetup,
  onSetup,
}: {
  job: JobDetail;
  waitingApproval: boolean;
  needsComputerSetup: boolean;
  onSetup: () => void;
}) {
  if (job.status.startsWith('waiting_') && !waitingApproval) {
    return (
      <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        {waitingText(job)}
        {needsComputerSetup && <TextAction onClick={onSetup}>Set up a computer</TextAction>}
      </p>
    );
  }
  if (!job.reason) return null;
  return <p className="text-xs text-muted-foreground">{cleanJobReason(job.reason)}</p>;
}

function ActiveJob({ job }: { job: JobDetail }) {
  const { state, refresh } = useWorkspace();
  const settings = useSettingsNavigation();
  const { events, problem } = useJobEvents(job.id, true);
  const [cancelling, setCancelling] = useState(false);
  const worker = state.workers.find((w) => w.id === job.workerId)?.name;
  const hasOnlineHost = hasAvailableComputerHost(state.workers, panelSnapshot(state).cloud);
  const needsComputerSetup =
    (job.status === 'waiting_worker' || job.status === 'waiting_resource') && !hasOnlineHost;
  const latest = events.at(-1);
  const waitingApproval = job.status === 'waiting_approval';
  const isCommand = Boolean(job.input.command && !job.input.engine);
  return (
    <section
      aria-label={`${jobLabel(job)}, ${statusWord(job.status)}`}
      className={cn(
        'flex flex-col gap-2 rounded-[14px] px-3.5 py-3',
        waitingApproval
          ? 'border border-amber-500/30 bg-amber-500/[0.06]'
          : 'bg-muted/55 dark:bg-muted/60',
      )}
    >
      <div className="flex items-start gap-2.5">
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span
            className={cn(
              'truncate',
              isCommand ? 'font-mono text-xs text-foreground' : 'text-sm font-medium',
            )}
          >
            {jobLabel(job)}
          </span>
          <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <span
              className={cn(
                'font-medium',
                waitingApproval ? 'text-amber-800 dark:text-amber-400' : 'text-foreground/85',
              )}
            >
              {statusWord(job.status)}
            </span>
            <span>·</span>
            <span>{worker ?? 'Not placed yet'}</span>
          </span>
        </span>
        <TextAction destructive onClick={() => setCancelling(true)}>
          Cancel
        </TextAction>
      </div>
      <ActiveJobNotice
        job={job}
        waitingApproval={waitingApproval}
        needsComputerSetup={needsComputerSetup}
        onSetup={() => settings.open('computers')}
      />
      {(!waitingApproval || (latest && latest.kind !== 'queued')) && (
        <p role="status" aria-live="polite" className="truncate text-xs text-muted-foreground">
          {latest ? eventLine(latest) : 'Waiting for progress…'}
        </p>
      )}
      <Problem>{problem}</Problem>
      {events.length > 0 && (
        <Disclosure summary="Progress log">
          <Mono>{events.map((e) => `${e.kind}: ${JSON.stringify(e.payload)}`).join('\n')}</Mono>
        </Disclosure>
      )}
      <Confirm
        open={cancelling}
        onOpenChange={setCancelling}
        title="Cancel this job?"
        confirmLabel="Cancel job"
        description="The computer stops this task. Anything it already did outside Botroom may still need a look."
        onConfirm={async () => {
          await cancelJob(job.id);
          await refresh();
        }}
      />
    </section>
  );
}

function RecentJob({ job, detail }: { job: JobDetail; detail: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex min-h-11 w-full items-center gap-2 px-3.5 py-2 text-left transition-colors hover:bg-accent/60"
      >
        <ChevronRight
          aria-hidden
          className={cn(
            'size-3.5 shrink-0 text-muted-foreground transition-transform',
            open && 'rotate-90',
          )}
          strokeWidth={1.75}
        />
        <span className="min-w-0 flex-1 truncate text-sm font-medium" title={detail || undefined}>
          {jobLabel(job)}
          {detail && <span className="font-normal text-muted-foreground"> · {detail}</span>}
        </span>
        <span
          className={cn(
            'shrink-0 text-xs',
            job.status === 'failed' ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {statusWord(job.status)}
        </span>
        <span className="tabular w-8 shrink-0 text-right text-xs text-muted-foreground">
          {age(job.created)}
        </span>
      </button>
      {open && <RecentJobBody job={job} />}
    </div>
  );
}

function RecentJobBody({ job }: { job: JobDetail }) {
  const missing = noEligibleComputer(job);
  return (
    <div className="flex flex-col gap-2 border-t border-border/70 px-3.5 py-3 text-sm">
      {missing ? <MissingComputer missing={missing} /> : <JobEnding job={job} />}
      {!missing && <JobOutput job={job} />}
      {(job.result?.truncated || job.result?.eventsTruncated) && (
        <p className="text-xs text-muted-foreground">
          Output or progress was cut at its safety limit.
        </p>
      )}
      <JobLog jobId={job.id} />
    </div>
  );
}

function MissingComputer({ missing }: { missing: Parameters<typeof noEligibleComputerText>[0] }) {
  const settings = useSettingsNavigation();
  return (
    <p className="flex flex-wrap items-center gap-x-2 text-muted-foreground">
      {noEligibleComputerText(missing)}
      <TextAction onClick={() => settings.open('computers')}>Set up a computer</TextAction>
    </p>
  );
}

function JobEnding({ job }: { job: JobDetail }) {
  if (job.status !== 'completed' && job.reasonCode !== 'cancelled' && isReasonCode(job.reasonCode))
    return (
      <EndingNote
        ending={{
          outcome: 'not_accepted',
          reasonCode: job.reasonCode,
          failure: null,
          provider: null,
          at: null,
        }}
      />
    );
  return job.reason ? <p className="text-muted-foreground">{job.reason}</p> : null;
}

function JobOutput({ job }: { job: JobDetail }) {
  const output =
    job.result?.output ||
    job.result?.error ||
    (job.result?.entries ? JSON.stringify(job.result.entries, null, 2) : '');
  if (!output) return <p className="text-muted-foreground">No output.</p>;
  return (
    <pre className="scroll-quiet max-h-56 overflow-auto rounded-[10px] bg-background/60 p-3 font-mono text-xs whitespace-pre-wrap break-words">
      {output}
    </pre>
  );
}

function JobLog({ jobId }: { jobId: string }) {
  const { events, problem } = useJobEvents(jobId, false);
  if (problem) return <Problem>{problem}</Problem>;
  if (!events.length) return null;
  return (
    <Disclosure summary="Progress log">
      <Mono>{events.map((e) => `${e.kind}: ${JSON.stringify(e.payload)}`).join('\n')}</Mono>
    </Disclosure>
  );
}
