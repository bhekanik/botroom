import { useMemo, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LoaderCircle } from 'lucide-react';
import { useWorkspace } from '@/workspace-context';
import { useVoiceSettings } from '@/voice';
import { useWebSearchSettings } from '@/web-search';
import { useAppleHealthSettings } from '@/settings/apple-health';
import { useHomeAssistantSettings } from '@/settings/home-assistant';
import { useWhatsAppSettings } from '@/settings/whatsapp';
import type { SectionId } from '@/routes';
import { FIRECRAWL_SECRET, settingsState, recheckConnector, type SettingsState } from '@/data';
import { vaultQuery } from './settings-queries';
import {
  appleHealthStatus,
  computerTools,
  googleStatus,
  homeAssistantStatus,
  jobSearchTool,
  searchStatus,
  voiceStatus,
  whatsappStatus,
  type ToolStatus,
} from './tool-status';
import { useManagedConnections } from '@/app-connections';
import { cn } from '@/lib';
import { Group, InlineError, LinkRow, Row, SectionTitle, quietButton } from '@/forms';
import { Button } from '@/components/ui/button';
import { useAction } from '@/forms';
import { PageExpiryGroup } from './PageExpiryGroup';

export function ToolsSection({ go }: { go: (section: SectionId) => void }) {
  const { state } = useWorkspace();
  const { outsideTools, localTools, workers, connectorChecks } = useMemo(
    () => settingsState(state),
    [state],
  );
  return (
    <div className="flex flex-col gap-7">
      <SectionTitle>Tools</SectionTitle>
      <Group title="Set up here">
        <AppConnectionsRow workers={workers} open={() => go('app-connections')} />
        <WebSearchRow open={() => go('web-search')} />
        <VoiceRow open={() => go('voice')} />
        <LinkRow
          label="Phone"
          help="Let bots place calls. To let bots ring your iPhone, open General."
          onClick={() => go('phone')}
        />
        <HomeAssistantRow open={() => go('home-assistant')} />
        <AppleHealthRow open={() => go('apple-health')} />
        <WhatsAppRow open={() => go('whatsapp')} />
        <JobSearchRow tool={jobSearchTool(outsideTools)} open={() => go('job-search')} />
        <LinkRow
          label="Skills"
          help="Manage instructions for recurring tasks."
          onClick={() => go('skills')}
        />
      </Group>
      <PageExpiryGroup />
      <OnComputers
        tools={localTools}
        workers={workers}
        checks={connectorChecks}
        openComputers={() => go('computers')}
      />
    </div>
  );
}

function AppConnectionsRow({
  workers,
  open,
}: {
  workers: SettingsState['workers'];
  open: () => void;
}) {
  const connections = useManagedConnections();
  const data = connections.isError ? undefined : connections.data;
  const status = googleStatus(workers, data?.available ? data : undefined);
  const readyCount = data
    ? data.apps.reduce(
        (sum, app) => sum + app.connections.filter((c) => c.state === 'ready').length,
        0,
      )
    : null;
  return (
    <ToolLink
      label="App connections"
      query={connections}
      errorHelp={`Couldn’t check your accounts. ${status}`.trim()}
      open={open}
      status={
        data?.available === false
          ? {
              help: `Not set up on this server. ${status}`.trim(),
              value: readyCount ? `${readyCount} saved` : undefined,
            }
          : {
              value:
                readyCount === null
                  ? 'Checking…'
                  : readyCount > 0
                    ? `${readyCount} connected`
                    : 'Not connected',
              help: status || 'Manage Google, GitHub and other accounts.',
            }
      }
    />
  );
}

function WebSearchRow({ open }: { open: () => void }) {
  const query = useWebSearchSettings();
  return (
    <ToolLink
      label="Web search"
      query={query}
      status={query.data ? searchStatus(query.data) : null}
      open={open}
    />
  );
}

function HomeAssistantRow({ open }: { open: () => void }) {
  const query = useHomeAssistantSettings();
  return (
    <ToolLink
      label="Home Assistant"
      query={query}
      status={query.data ? homeAssistantStatus(query.data) : null}
      open={open}
    />
  );
}

function AppleHealthRow({ open }: { open: () => void }) {
  const query = useAppleHealthSettings();
  return (
    <ToolLink
      label="Apple Health"
      query={query}
      status={query.data ? appleHealthStatus(query.data) : null}
      open={open}
    />
  );
}

function WhatsAppRow({ open }: { open: () => void }) {
  const query = useWhatsAppSettings();
  return (
    <ToolLink
      label="WhatsApp"
      query={query}
      status={query.data ? whatsappStatus(query.data) : null}
      open={open}
    />
  );
}

function VoiceRow({ open }: { open: () => void }) {
  const query = useVoiceSettings();
  return (
    <ToolLink
      label="Voice"
      query={query}
      status={query.data ? voiceStatus(query.data.providers) : null}
      open={open}
    />
  );
}

function ToolLink({
  label,
  query,
  status,
  errorHelp,
  open,
}: {
  label: string;
  query: { isError: boolean; refetch: () => void };
  status: ToolStatus | null;
  errorHelp?: string;
  open: () => void;
}) {
  if (status && !query.isError)
    return (
      <LinkRow
        stackValueOnMobile
        label={label}
        help={status.help}
        value={status.value}
        onClick={open}
      />
    );
  if (!query.isError)
    return <LinkRow stackValueOnMobile label={label} value="Checking…" onClick={open} />;
  return (
    <Row
      className="max-sm:flex-col max-sm:items-stretch max-sm:[&_button]:min-h-11"
      label={label}
      help={errorHelp ?? 'Couldn’t check whether it’s set up.'}
    >
      <button type="button" className={quietButton} onClick={() => void query.refetch()}>
        Try again
      </button>
      <button type="button" className={quietButton} onClick={open} aria-label={`Open ${label}`}>
        Open
      </button>
    </Row>
  );
}

function JobSearchRow({
  tool,
  open,
}: {
  tool: SettingsState['outsideTools'][number] | undefined;
  open: () => void;
}) {
  const query = useQuery(vaultQuery);
  const saved = query.data?.secrets.some((secret) => secret.name === FIRECRAWL_SECRET);
  const status: ToolStatus | null = !query.data
    ? null
    : saved
      ? { value: 'Key saved' }
      : tool?.usingHouseholdKey
        ? {
            help: 'Uses the household’s Firecrawl key until you add yours.',
          }
        : {
            value: 'Not set up',
            help: 'Your bot asks for a Firecrawl key on its first job search.',
          };
  return <ToolLink label="Job search" query={query} status={status} open={open} />;
}

function OnComputers({
  tools,
  workers,
  checks,
  openComputers,
}: {
  tools: SettingsState['localTools'];
  workers: SettingsState['workers'];
  checks: SettingsState['connectorChecks'];
  openComputers: () => void;
}) {
  const offered = computerTools(workers);
  return (
    <Group title="On your computers">
      {tools.map((tool) => (
        <Row key={tool.id} label={tool.name} help={tool.description}>
          <span className="text-sm text-muted-foreground">
            {tool.available ? tool.permissions : 'Not installed'}
          </span>
        </Row>
      ))}
      {offered.map((computer) => (
        <Row key={computer.key} label={computer.name} help={computer.help}>
          <span className="text-sm text-muted-foreground">{computer.value}</span>
        </Row>
      ))}
      {checks.map((check) => (
        <ConnectorProblem key={`${check.workerId}:${check.email}:${check.service}`} check={check} />
      ))}
      {!tools.length && !offered.length && <Row label="No tools on your computers yet" />}
      <LinkRow
        label="Set up on a computer"
        help="Choose a computer to sign in or change access."
        onClick={openComputers}
      />
    </Group>
  );
}

function ConnectorProblem({ check }: { check: SettingsState['connectorChecks'][number] }) {
  const { refresh } = useWorkspace();
  const action = useAction();
  const button = useRef<HTMLButtonElement>(null);
  const service =
    check.service === 'drive' || check.service === 'calendar' || check.service === 'sheets'
      ? check.service
      : null;
  const recheck = () => {
    if (!service) return;
    void action.run('check', async () => {
      const result = await recheckConnector({
        workerId: check.workerId,
        email: check.email,
        service,
      });
      if (result.code === 'ok' && document.activeElement === button.current) {
        button.current
          ?.closest('[role="dialog"]')
          ?.querySelector<HTMLElement>('[data-section-title]')
          ?.focus({ preventScroll: true });
      }
      await refresh();
      if (result.code !== 'ok')
        throw new Error(
          'This check did not confirm the connection. Follow the steps above, then check again.',
        );
    });
  };
  const fix = check.fix.replace(/then ask again\.?$/, 'then select Check again.');
  return (
    <Row
      className="flex-col items-stretch break-words sm:flex-row sm:items-center"
      label={`${check.label} · ${check.email} · ${check.computer}`}
      help={
        <>
          {check.message} {fix}
          <InlineError message={action.error} className="mt-2 px-0" />
        </>
      }
    >
      <div className="flex flex-wrap items-center justify-end gap-2">
        {check.link && (
          <a
            href={check.link}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(quietButton, 'inline-flex items-center')}
          >
            Open the fix
          </a>
        )}
        {service && (
          <Button
            ref={button}
            variant="secondary"
            focusableWhenDisabled
            disabled={action.pending !== null}
            aria-busy={action.pending !== null}
            onClick={recheck}
          >
            {action.pending && <LoaderCircle aria-hidden className="size-4 animate-spin" />}
            {action.pending ? 'Checking…' : 'Check again'}
          </Button>
        )}
      </div>
    </Row>
  );
}
