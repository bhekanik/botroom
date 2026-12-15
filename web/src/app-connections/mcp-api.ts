import { queryOptions, useQuery } from '@tanstack/react-query';
import { getV1, postV1 } from '@/data';
import {
  parseMcpServers,
  parseMcpServerReceipt,
} from '../../../contracts/generated/client.generated.mjs';
import type { McpServerChange } from '../../../contracts/generated/api-types.generated.ts';

export const mcpServersKey = ['mcp-servers'] as const;

export const mcpServersQuery = queryOptions({
  queryKey: mcpServersKey,
  queryFn: ({ signal }) => getV1('/api/v1/mcp-servers', signal).then(parseMcpServers),
  staleTime: 30_000,
  retry: false,
});

export const useMcpServers = () => useQuery(mcpServersQuery);

export const changeMcpServer = (input: McpServerChange) =>
  postV1('/api/v1/mcp-servers', input).then(parseMcpServerReceipt);
