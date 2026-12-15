import { useQuery } from '@tanstack/react-query';
import { ApiError, accessRequest } from '@/data/api';
import { AccessSchema } from './settings-data';
import type { WorkspaceState } from './schema';

export function useAccess() {
  return useQuery({
    queryKey: ['access'],
    queryFn: () => accessRequest('/api/access'),
    select: (raw) => AccessSchema.parse(raw),
    retry: false,
    staleTime: 60_000,
  });
}

export function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]!.toUpperCase())
      .join('') || 'B'
  );
}

export function accessUnavailable(error: Error | null): boolean {
  return error instanceof ApiError && error.status === 404;
}

export const householdRequest = { pending: false };

export function viewerIsOwner(state: WorkspaceState): boolean {
  const viewer: unknown = (state as Record<string, unknown>).viewer;
  if (!viewer || typeof viewer !== 'object') return true;
  const owner = (viewer as Record<string, unknown>).owner;
  return typeof owner === 'boolean' ? owner : true;
}

export const FIRECRAWL_SECRET = 'firecrawl_api_key';
