import { useQuery } from '@tanstack/react-query';
import type { TrustComputers } from '../../../contracts/generated/api-types.generated.ts';
import { panelSnapshot, readTrustComputers, type WorkspaceState } from '@/data';
import { useWorkspace } from '@/workspace-context';

export const trustComputersKey = ['trust', 'computers'] as const;

export const OWN_COMPUTER_COPY = {
  hard: 'Its own computer can open any public website without asking. Your network stays blocked.',
  open: 'Its own computer reaches the internet directly. Your network stays blocked.',
} as const;

export function ownComputerLine(
  state: WorkspaceState,
  botId: string,
  computers: TrustComputers | null | undefined,
): string | null {
  const computer = panelSnapshot(state).botComputers.get(botId);
  if (!computer?.host || computer.state === 'none') return null;
  const boundaries = computers?.computers.find((row) => row.name === computer.host)?.boundaries;
  if (boundaries?.includes('hard')) return OWN_COMPUTER_COPY.hard;
  return boundaries?.includes('open') ? OWN_COMPUTER_COPY.open : null;
}

export function useOwnComputerLine(botId: string): string | null {
  const { state } = useWorkspace();
  const hosted = !!panelSnapshot(state).botComputers.get(botId)?.host;
  const computers = useQuery({
    queryKey: trustComputersKey,
    queryFn: ({ signal }) => readTrustComputers(signal),
    retry: false,
    enabled: hosted,
  });
  return ownComputerLine(state, botId, computers.data);
}
