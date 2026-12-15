import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { settingsState, errorMessage } from '@/data';
import type { SectionId } from '@/routes';
import { useWorkspace } from '@/workspace-context';
import { Group, Help, LinkRow, Row, SectionTitle, quietButton } from '@/forms';
import { RuleForm, type Editing } from '@/trust';
import { SafetyAllowed } from './SafetyAllowed';
import { SafetyAudit } from './SafetyAudit';
import { SafetyBotReach } from './SafetyBotReach';
import { SafetyComputers } from './SafetyComputers';
import { SafetyRules } from './SafetyRules';
import { trustComputersQuery, trustQuery } from './settings-queries';

function useSafetyTrust() {
  const trust = useQuery(trustQuery);
  const [retryingFailed, setRetryingFailed] = useState(false);
  const retrying = trust.isFetching || retryingFailed;
  const retry = () => {
    if (retrying) return;
    setRetryingFailed(true);
    void trust.refetch().finally(() => setRetryingFailed(false));
  };
  return {
    data: trust.data ?? null,
    isPending: trust.isPending,
    error: trust.error,
    failed: !!trust.error || retryingFailed,
    retrying,
    retry,
    refetch: trust.refetch,
  };
}

function SafetyTrustBlock({ trust }: { trust: ReturnType<typeof useSafetyTrust> }) {
  const data = trust.data;
  const help = trust.error ? errorMessage(trust.error) : 'Try loading it again.';
  const retryButton = (
    <button
      type="button"
      className={quietButton}
      aria-disabled={trust.retrying || undefined}
      onClick={trust.retry}
    >
      {trust.retrying ? 'Trying…' : 'Try again'}
    </button>
  );
  if (!data && (!trust.isPending || trust.failed))
    return (
      <Group title="Allowed">
        <Row label="What is allowed isn’t available right now" help={help}>
          {retryButton}
        </Row>
      </Group>
    );
  return (
    <>
      {trust.failed && (
        <div role="alert">
          <Group>
            <Row label="Could not refresh what is allowed and recent activity." help={help}>
              {retryButton}
            </Row>
          </Group>
        </div>
      )}
      <SafetyAllowed
        capabilities={data?.capabilities ?? []}
        loaded={!!data}
        onChanged={() => void trust.refetch()}
      />
    </>
  );
}

export function SafetySection({ go }: { go: (section: SectionId) => void }) {
  const { state } = useWorkspace();
  const { policy } = useMemo(() => settingsState(state), [state]);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [statusBot, setStatusBot] = useState<string | null>(null);
  const trust = useSafetyTrust();
  const computers = useQuery(trustComputersQuery);
  if (!policy) return <Help>Safety isn’t available from this server.</Help>;
  if (editing)
    return <RuleForm policy={policy} editing={editing} onClose={() => setEditing(null)} />;
  const data = trust.data;
  return (
    <div className="flex flex-col gap-7">
      <SectionTitle>Safety</SectionTitle>
      <SafetyRules
        policy={policy}
        onNew={() => setEditing({ id: null, rule: null, revision: policy.revision })}
        onEdit={(row) => setEditing({ id: row.id, rule: row.rule, revision: policy.revision })}
      />
      <SafetyTrustBlock trust={trust} />
      <SafetyBotReach
        statuses={data?.status ?? []}
        selected={statusBot}
        onSelect={setStatusBot}
        computers={computers.data}
      />
      <SafetyComputers
        boundaries={computers.data ?? null}
        retry={
          computers.isError && !computers.isFetching ? () => void computers.refetch() : undefined
        }
        go={go}
      />
      <Group>
        <LinkRow
          label="Keys and passwords"
          help="Passwords and keys your bots use on websites. Each tool keeps its own key on its own page."
          onClick={() => go('secrets')}
        />
      </Group>
      <SafetyAudit trust={data} onChanged={() => trust.refetch()} />
    </div>
  );
}
