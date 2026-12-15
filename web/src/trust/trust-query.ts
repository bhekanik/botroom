import { queryOptions, type QueryClient } from '@tanstack/react-query';
import type { TrustRead } from '../../../contracts/generated/api-types.generated.ts';
import { readTrust } from '@/data';
import { trustKey } from './data';

export const TRUST_FRESH_MS = 60_000;

export const trustQuery = queryOptions({
  queryKey: trustKey,
  queryFn: ({ signal }) => readTrust(signal),
  staleTime: TRUST_FRESH_MS,
  retry: false,
});

export function withoutTrustGrant(data: TrustRead, id: string): TrustRead {
  return {
    ...data,
    capabilities: data.capabilities.filter((row) => row.id !== id),
    status: data.status.map((row) => ({
      ...row,
      egress: row.egress.filter((grant) => grant.id !== id),
    })),
  };
}

export async function removeRevokedTrustGrant(client: QueryClient, id: string) {
  const query = { queryKey: trustKey, exact: true };
  await client.cancelQueries(query);
  client.setQueryData<TrustRead>(trustKey, (current) =>
    current ? withoutTrustGrant(current, id) : current,
  );
  void client.invalidateQueries(query);
}
