import { queryOptions, useQuery } from '@tanstack/react-query';
import { getV1, postV1 } from '@/data';
import {
  parseManagedConnections,
  parseManagedConnectionReceipt,
} from '../../../contracts/generated/client.generated.mjs';
import type { ManagedConnectionChange } from '../../../contracts/generated/api-types.generated.ts';

export const accountsKey = ['managed-connections'] as const;
export const accountsQuery = queryOptions({
  queryKey: accountsKey,
  queryFn: ({ signal }) =>
    getV1('/api/v1/managed-connections', signal).then(parseManagedConnections),
  staleTime: 30_000,
  retry: false,
});
export const useManagedConnections = () => useQuery(accountsQuery);
export const changeConnection = (input: ManagedConnectionChange) =>
  postV1('/api/v1/managed-connections', input).then(parseManagedConnectionReceipt);
