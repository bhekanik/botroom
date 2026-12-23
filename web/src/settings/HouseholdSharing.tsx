import { useId, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { openRouterKey, settingsState, shareWithHousehold } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { useVoiceSettings, voiceKey } from '@/voice';
import { useWebSearchSettings, webSearchKey } from '@/web-search';
import { Group, InlineError, Row } from '@/forms';
import { Switch } from '@/components/ui/switch';
import { customProvidersKey } from './custom-providers-data';
import { modelKeys, toolKeys, type Shared } from './household-shared-keys';
import { subscriptionKey } from './subscription-data';
import { customProvidersQuery, openRouterQuery, subscriptionQuery } from './settings-queries';
import { jobSearchTool } from './tool-status';
import { Button } from '@/components/ui/button';

function useSharedKeys() {
  const { state } = useWorkspace();
  const subscription = useQuery(subscriptionQuery);
  const openRouter = useQuery(openRouterQuery);
  const custom = useQuery(customProvidersQuery);
  const search = useWebSearchSettings();
  const voice = useVoiceSettings();
  const firecrawl = jobSearchTool(useMemo(() => settingsState(state), [state]).outsideTools);
  const queries = [subscription, openRouter, custom, search, voice];
  const rows = [
    ...modelKeys(subscription.data, openRouter.data, custom.data),
    ...toolKeys(search.data, voice.data, firecrawl),
  ];
  return {
    rows,
    loading: queries.some((query) => query.isPending),
    failed: queries.filter((query) => query.isError),
  };
}

export function HouseholdSharing() {
  const { rows, loading, failed } = useSharedKeys();
  return (
    <div className="flex flex-col gap-2">
      <Group title="Shared with your household">
        {rows.map((row) => (
          <ShareRow key={row.service} row={row} />
        ))}
        {loading && <Row label={<span role="status">Loading shared keys…</span>} />}
        {failed.length > 0 && (
          <Row label={<span role="alert">Couldn’t load all shared keys</span>}>
            <Button
              variant="outline"
              disabled={failed.every((query) => query.isFetching)}
              onClick={() => {
                for (const query of failed) void query.refetch({ cancelRefetch: false });
              }}
            >
              Try again
            </Button>
          </Row>
        )}
        {!loading && failed.length === 0 && rows.length === 0 && (
          <Row
            label="Nothing to share yet"
            help="A key you add for models, web search, voice or job search shows up here. Your household uses it until they add their own."
          />
        )}
      </Group>
    </div>
  );
}

function ShareRow({ row }: { row: Shared }) {
  const id = useId();
  const client = useQueryClient();
  const { refresh } = useWorkspace();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = async (enabled: boolean) => {
    setPending(true);
    setError(null);
    try {
      await shareWithHousehold({ service: row.service, enabled });
      await Promise.all(
        [subscriptionKey, openRouterKey, customProvidersKey, webSearchKey, voiceKey].map(
          (queryKey) => client.invalidateQueries({ queryKey }),
        ),
      );
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Couldn’t change that.');
    } finally {
      setPending(false);
    }
  };
  return (
    <>
      <Row
        labelFor={id}
        label={row.label}
        help={`${row.help} Switch it off and your household is asked to set up their own.`}
      >
        <Switch
          id={id}
          checked={row.shared}
          disabled={pending}
          onCheckedChange={(next) => void change(next)}
        />
      </Row>
      <InlineError message={error} />
    </>
  );
}
