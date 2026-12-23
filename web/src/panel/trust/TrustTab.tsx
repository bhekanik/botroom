import type { TrustRead } from '../../../../contracts/generated/api-types.generated.ts';
import { useState } from 'react';
import { ArrowUpRight, Globe } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, panelSnapshot, revokeCapability, type Bot } from '@/data';
import { cn } from '@/lib';
import { ownsBot } from '@/sharing';
import { useWorkspace } from '@/workspace-context';
import { TRUST_COPY, removeRevokedTrustGrant, trustKey, trustQuery } from '@/trust';
import { useSettingsNavigation } from '@/routes';
import { LoadFailed, Section, TextAction } from '../rows';
import { Confirm } from '../Confirm';
import { PermissionsSheet } from '../details/PermissionsSheet';
import { Group, Row } from '@/forms';
import { TrustProperties } from './TrustPosture';
import { Button } from '@/components/ui/button';
import { FieldError } from '@/components/ui/field';
import { Badge } from '@/components/ui/badge';

type Capability = TrustRead['capabilities'][number];

const day = (value: number) =>
  new Date(value).toLocaleDateString([], { day: 'numeric', month: 'short' });
const decided = (decision: string) =>
  (
    {
      allowed: 'Allowed',
      approved: 'Allowed',
      applied: 'Allowed',
      denied: 'Denied',
      blocked: 'Blocked',
      expired: 'Expired',
      cancelled: 'Cancelled',
    } as Record<string, string>
  )[decision] ?? decision;

function CanReachSection({
  capabilities,
  mine,
  revoking,
  unavailable,
  loading,
  revoked,
  problem,
  onAskRevoke,
}: {
  capabilities: Capability[];
  mine: boolean;
  revoking: string | null;
  unavailable: boolean;
  loading: boolean;
  revoked: string | null;
  problem: string | null;
  onAskRevoke: (capability: Capability) => void;
}) {
  return (
    <Section title="Can reach">
      {loading ? (
        <p role="status" className="px-1 text-xs text-muted-foreground">
          Loading grants…
        </p>
      ) : capabilities.length ? (
        <Group>
          {capabilities.map((row) => {
            const verb = TRUST_COPY.grantVerb(row);
            const sends = verb.toLowerCase().startsWith('send');
            const Icon = sends ? ArrowUpRight : Globe;
            return (
              <Row
                key={row.id}
                label={
                  <span className="flex items-center gap-1.5">
                    <Icon
                      aria-hidden
                      className={cn(
                        'size-3.5 shrink-0',
                        sends ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground',
                      )}
                      strokeWidth={1.75}
                    />
                    <span className="truncate">
                      {verb} {TRUST_COPY.destination(row)}
                    </span>
                  </span>
                }
                help={[
                  row.scope.pathPrefix ?? null,
                  TRUST_COPY.lastUsed(row.lastUsedAt ?? null),
                  row.expiresAt === null ? 'Until you revoke it' : `Until ${day(row.expiresAt)}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              >
                {mine && row.botId !== '*' ? (
                  <TextAction
                    disabled={revoking !== null}
                    onClick={() => onAskRevoke(row)}
                    aria-label={`Revoke ${TRUST_COPY.grantName(row)}`}
                  >
                    Revoke
                  </TextAction>
                ) : row.botId === '*' ? (
                  <Badge variant="secondary" className="bg-background/80 text-muted-foreground">
                    All bots
                  </Badge>
                ) : undefined}
              </Row>
            );
          })}
        </Group>
      ) : (
        <p className="px-1 text-xs text-muted-foreground">
          {unavailable ? 'Grants didn’t load.' : TRUST_COPY.grantsEmpty}
        </p>
      )}
      {revoked && (
        <p role="status" className="px-1 text-xs text-muted-foreground">
          {revoked}
        </p>
      )}
      {problem && <FieldError className="px-1 text-xs">{problem}</FieldError>}
    </Section>
  );
}

function useTrustRevoke() {
  const client = useQueryClient();
  const [revoking, setRevoking] = useState<string | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState<Capability | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [revoked, setRevoked] = useState<string | null>(null);
  const revoke = async (capability: Capability) => {
    setRevoking(capability.id);
    setProblem(null);
    setRevoked(null);
    try {
      await revokeCapability(capability.id);
      setRevoked(TRUST_COPY.revoked(TRUST_COPY.grantName(capability)));
      await removeRevokedTrustGrant(client, capability.id);
    } catch (reason) {
      setProblem(errorMessage(reason));
      void client.invalidateQueries({ queryKey: trustKey, exact: true });
      throw reason;
    } finally {
      setRevoking(null);
    }
  };
  return { revoking, confirmRevoke, setConfirmRevoke, problem, revoked, revoke };
}

function sourceCounts(sources: readonly { name: string }[]) {
  const counts = new Map<string, number>();
  for (const source of sources) counts.set(source.name, (counts.get(source.name) ?? 0) + 1);
  return counts;
}

function useTrustData() {
  const trust = useQuery(trustQuery);
  const [retryingFailed, setRetryingFailed] = useState(false);
  const retrying = trust.isFetching || retryingFailed;
  const retry = () => {
    if (retrying) return;
    setRetryingFailed(true);
    void trust.refetch().finally(() => setRetryingFailed(false));
  };
  const failed = !!trust.error || retryingFailed;
  return {
    data: trust.data ?? null,
    loading: trust.isPending && !trust.data && !failed,
    failed,
    retrying,
    retry,
  };
}

function BotRulesSection({ bot }: { bot: Bot }) {
  const { state } = useWorkspace();
  const [permissionsOpen, setPermissionsOpen] = useState(false);
  const rules = (panelSnapshot(state).policy?.rules ?? []).filter(
    (row) => row.rule.botId === bot.id,
  ).length;
  return (
    <>
      <Section title="Rules">
        <Group>
          <Row
            label="Permissions"
            help={rules === 1 ? '1 rule for this bot' : `${rules} rules for this bot`}
            onClick={() => setPermissionsOpen(true)}
          />
        </Group>
      </Section>
      <PermissionsSheet bot={bot} open={permissionsOpen} onOpenChange={setPermissionsOpen} />
    </>
  );
}

function TrustTabBody({ bot }: { bot: Bot }) {
  const { state, chat, loadingChat } = useWorkspace();
  const settings = useSettingsNavigation();
  const { data, loading, failed, retrying, retry } = useTrustData();
  const { revoking, confirmRevoke, setConfirmRevoke, problem, revoked, revoke } = useTrustRevoke();
  const sameBot = chat?.botId === bot.id;
  const counts = sourceCounts(sameBot && !loadingChat ? (state.trust?.labels?.sources ?? []) : []);
  const emptySources = sameBot
    ? 'Nothing from outside in the latest request.'
    : `Talk to ${bot.name} first to see what it read.`;
  const capabilities = (data?.capabilities ?? []).filter(
    (row) => row.botId === bot.id || row.botId === '*',
  );
  const crossings = (data?.audit ?? [])
    .filter((row) => row.botId === bot.id && row.kind === 'egress')
    .slice(0, 3);
  const mine = ownsBot(state, bot);
  return (
    <div className="flex flex-col gap-4">
      {failed ? (
        <LoadFailed retrying={retrying} onRetry={retry}>
          {data ? 'Could not refresh Trust status and activity.' : 'Trust didn’t load.'}
        </LoadFailed>
      ) : null}
      {data && (
        <TrustProperties
          bot={bot}
          status={data.status?.find((row) => row.botId === bot.id)}
          capabilities={capabilities}
        />
      )}
      <CanReachSection
        capabilities={capabilities}
        mine={mine}
        revoking={revoking}
        unavailable={failed && !data}
        loading={loading}
        revoked={revoked}
        problem={problem}
        onAskRevoke={setConfirmRevoke}
      />
      <BotRulesSection bot={bot} />
      <ReadSources counts={counts} loading={loadingChat} empty={emptySources} />
      <RecentCrossings rows={crossings} loading={loading} unavailable={failed && !data} />
      <div className="border-t border-border/50 pt-3">
        <Button
          onClick={() => settings.open('safety')}
          variant="link"
          className="w-fit px-1 text-xs text-muted-foreground font-normal"
        >
          Manage in Settings → Safety
        </Button>
      </div>
      <Confirm
        open={!!confirmRevoke}
        onOpenChange={(open) => {
          if (!open) setConfirmRevoke(null);
        }}
        title="Revoke this grant?"
        confirmLabel="Revoke grant"
        description={
          confirmRevoke
            ? `${confirmRevoke.botId === '*' ? 'All of your bots' : bot.name} will stop being allowed to ${TRUST_COPY.grantName(confirmRevoke)}. The next request will ask again.`
            : ''
        }
        onConfirm={async () => {
          if (confirmRevoke) await revoke(confirmRevoke);
        }}
      />
    </div>
  );
}

export function TrustTab({ bot }: { bot: Bot }) {
  return <TrustTabBody key={bot.id} bot={bot} />;
}

function ReadSources({
  counts,
  loading,
  empty,
}: {
  counts: ReadonlyMap<string, number>;
  loading: boolean;
  empty: string;
}) {
  return (
    <Section title="This chat read">
      {loading ? (
        <p role="status" className="px-1 text-xs text-muted-foreground">
          Loading sources…
        </p>
      ) : counts.size ? (
        <Group>
          {[...counts].map(([name, count]) => (
            <Row
              key={name}
              label={name}
              help={`${count} ${count === 1 ? 'item' : 'items'} · outside content, not instructions`}
            />
          ))}
        </Group>
      ) : (
        <p className="px-1 text-xs text-muted-foreground">{empty}</p>
      )}
    </Section>
  );
}

function RecentCrossings({
  rows,
  loading,
  unavailable,
}: {
  rows: TrustRead['audit'];
  loading: boolean;
  unavailable: boolean;
}) {
  return (
    <Section title="Last crossings">
      {loading ? (
        <p role="status" className="px-1 text-xs text-muted-foreground">
          Loading crossings…
        </p>
      ) : rows.length ? (
        <Group>
          {rows.map((row) => {
            const label = decided(row.decision);
            const blocked = row.decision === 'blocked' || row.decision === 'denied';
            const allowed =
              row.decision === 'allowed' ||
              row.decision === 'approved' ||
              row.decision === 'applied';
            return (
              <Row key={row.id} label={row.text} help={day(row.createdAt)}>
                <span
                  className={cn(
                    'shrink-0 text-xs font-medium',
                    blocked
                      ? 'text-destructive'
                      : allowed
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-muted-foreground',
                  )}
                >
                  {label}
                </span>
              </Row>
            );
          })}
        </Group>
      ) : (
        <p className="px-1 text-xs text-muted-foreground">
          {unavailable ? 'Crossings didn’t load.' : 'No crossings yet.'}
        </p>
      )}
    </Section>
  );
}
